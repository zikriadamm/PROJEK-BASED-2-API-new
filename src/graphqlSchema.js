const { buildSchema, graphql, parse } = require('graphql');
const config = require('./config');
const storage = require('./storage');
const { validasiExpenseV2 } = require('./validators');
const { getPublicApis } = require('./moduleLoader');

const MAX_QUERY_DEPTH = 5;
const MAX_QUERY_ALIASES = 10;

function validateQueryLimits(queryStr) {
  let doc;
  try {
    doc = parse(queryStr);
  } catch (_) {
    return null; // Biarkan graphql() mengembalikan pesan syntax error standar
  }

  const fragments = Object.create(null);
  for (const def of doc.definitions) {
    if (def.kind === 'FragmentDefinition') {
      fragments[def.name.value] = def;
    }
  }

  let aliasCount = 0;

  function inspectSelectionSet(selectionSet, depth, visitedFragments) {
    if (!selectionSet || !Array.isArray(selectionSet.selections)) return null;
    if (depth > MAX_QUERY_DEPTH) {
      return `400: Kedalaman query GraphQL melebihi batas maksimal (${MAX_QUERY_DEPTH}).`;
    }

    for (const sel of selectionSet.selections) {
      if (sel.kind === 'Field') {
        if (sel.alias) {
          aliasCount += 1;
          if (aliasCount > MAX_QUERY_ALIASES) {
            return `400: Jumlah alias GraphQL melebihi batas maksimal (${MAX_QUERY_ALIASES}).`;
          }
        }
        if (
          config.NODE_ENV === 'production' &&
          (sel.name.value === '__schema' || sel.name.value === '__type')
        ) {
          return '400: Introspection GraphQL dinonaktifkan pada mode production.';
        }
        if (sel.selectionSet) {
          const err = inspectSelectionSet(sel.selectionSet, depth + 1, visitedFragments);
          if (err) return err;
        }
      } else if (sel.kind === 'InlineFragment') {
        const err = inspectSelectionSet(sel.selectionSet, depth, visitedFragments);
        if (err) return err;
      } else if (sel.kind === 'FragmentSpread') {
        const name = sel.name.value;
        if (!visitedFragments.has(name) && fragments[name]) {
          const nextVisited = new Set(visitedFragments);
          nextVisited.add(name);
          const err = inspectSelectionSet(fragments[name].selectionSet, depth, nextVisited);
          if (err) return err;
        }
      }
    }
    return null;
  }

  for (const def of doc.definitions) {
    if (def.kind === 'OperationDefinition') {
      const err = inspectSelectionSet(def.selectionSet, 1, new Set());
      if (err) return err;
    }
  }
  return null;
}

const schema = buildSchema(`
  type Cost {
    originalAmount: Float!
    originalCurrency: String!
    convertedIDR: Float!
    exchangeRateIDR: Float!
    formattedIDR: String!
  }

  type Weather {
    temperature: Float
    temperatureFormatted: String
    windSpeed: Float
    windSpeedFormatted: String
    weatherCode: Int
    condition: String
    sumber: String
    status: String
  }

  type FinancialSummary {
    budgetLimitIDR: Float!
    totalSpentIDR: Float!
    remainingBudgetIDR: Float!
    utilizationPercent: Float!
    budgetStatus: String!
  }

  type Expense {
    id: Int!
    activityId: Int!
    title: String!
    category: String!
    amount: Float!
    currency: String!
    cost: Cost!
    date: String!
    notes: String
    submittedBy: String
    activity: Activity
  }

  type Activity {
    id: Int!
    title: String!
    location: String!
    latitude: Float
    longitude: Float
    unit: String
    leadResearcher: String
    budgetLimitIDR: Float!
    startDate: String
    endDate: String
    status: String!
    description: String
    financialSummary: FinancialSummary!
    currentWeather: Weather
    expenses: [Expense!]!
  }

  input CreateExpenseInput {
    activityId: Int!
    title: String!
    category: String!
    amount: Float!
    currency: String!
    date: String!
    notes: String
  }

  type Query {
    activities(status: String): [Activity!]!
    activity(id: Int!): Activity
    expenses(activityId: Int, category: String): [Expense!]!
    expense(id: Int!): Expense
  }

  type Mutation {
    createExpense(input: CreateExpenseInput!): Expense!
    deleteExpense(id: Int!): Expense!
  }
`);

function formatCost(amount, currency, rates) {
  const conv = getPublicApis().konversiKeIDR(amount, currency, rates);
  return {
    originalAmount: amount,
    originalCurrency: currency,
    convertedIDR: conv.nominalIDR,
    exchangeRateIDR: conv.kursPerSatuanIDR,
    formattedIDR: conv.formatRupiah
  };
}

function formatActivity(act, allActivities, allExpenses, rates) {
  const actExpenses = allExpenses.filter((e) => e.activityId === act.id);
  const totalSpentIDR = actExpenses.reduce(
    (sum, e) => sum + getPublicApis().konversiKeIDR(e.amount, e.currency, rates).nominalIDR,
    0
  );
  const remainingBudgetIDR = act.budgetLimitIDR - totalSpentIDR;
  const utilizationPercent =
    act.budgetLimitIDR > 0 ? Number(((totalSpentIDR / act.budgetLimitIDR) * 100).toFixed(2)) : 0;
  const budgetStatus =
    totalSpentIDR > act.budgetLimitIDR ? 'MELEBIHI_BATAS' : utilizationPercent >= 80 ? 'WASPADA' : 'AMAN';

  return {
    ...act,
    status: act.status || 'ACTIVE',
    financialSummary: {
      budgetLimitIDR: act.budgetLimitIDR,
      totalSpentIDR,
      remainingBudgetIDR,
      utilizationPercent,
      budgetStatus
    },
    currentWeather: () =>
      getPublicApis().getWeatherForecast(act.latitude ?? -0.836, act.longitude ?? 119.893),
    expenses: () => actExpenses.map((e) => formatExpense(e, allActivities, allExpenses, rates))
  };
}

function formatExpense(exp, allActivities, allExpenses, rates) {
  const parent = allActivities.find((a) => a.id === exp.activityId) || null;
  return {
    ...exp,
    notes: exp.notes || '',
    submittedBy: exp.submittedBy || '-',
    cost: formatCost(exp.amount, exp.currency, rates),
    activity: () => (parent ? formatActivity(parent, allActivities, allExpenses, rates) : null)
  };
}

async function loadDataset() {
  const [activities, expenses, rateInfo] = await Promise.all([
    storage.getActivities(),
    storage.getExpenses(),
    getPublicApis().getLiveRates()
  ]);
  return { activities, expenses, rates: rateInfo.rates };
}

const rootValue = {
  async activities({ status }) {
    const { activities, expenses, rates } = await loadDataset();
    const list = status
      ? activities.filter((a) => String(a.status).toUpperCase() === status.toUpperCase())
      : activities;
    return list.map((a) => formatActivity(a, activities, expenses, rates));
  },

  async activity({ id }) {
    const { activities, expenses, rates } = await loadDataset();
    const found = activities.find((a) => a.id === id);
    return found ? formatActivity(found, activities, expenses, rates) : null;
  },

  async expenses({ activityId, category }) {
    const { activities, expenses, rates } = await loadDataset();
    let list = expenses;
    if (activityId !== undefined && activityId !== null) {
      list = list.filter((e) => e.activityId === activityId);
    }
    if (category) {
      list = list.filter((e) => e.category.toLowerCase() === category.toLowerCase());
    }
    return list.map((e) => formatExpense(e, activities, expenses, rates));
  },

  async expense({ id }) {
    const { activities, expenses, rates } = await loadDataset();
    const found = expenses.find((e) => e.id === id);
    return found ? formatExpense(found, activities, expenses, rates) : null;
  },

  async createExpense({ input }, context) {
    if (!context || !context.user) {
      throw new Error('401: Token autentikasi Bearer wajib disertakan untuk membuat pengeluaran.');
    }

    const validationErr = validasiExpenseV2(input, false);
    if (validationErr) {
      throw new Error(`400: ${validationErr}`);
    }

    const rateInfo = await getPublicApis().getLiveRates();

    const outcome = await storage.updateExpenses(async (expenses, ctx) => {
      const activities = await ctx.getActivities();
      if (!activities.some((a) => a.id === input.activityId)) {
        return { commit: false, missingActivity: true };
      }

      const item = {
        id: storage.nextId(expenses),
        activityId: input.activityId,
        title: input.title.trim(),
        category: input.category.toLowerCase().trim(),
        amount: Number(input.amount),
        currency: input.currency.toUpperCase().trim(),
        date: input.date,
        notes: input.notes ? input.notes.trim() : '',
        submittedBy: `${context.user.fullName} (${context.user.identifier || context.user.username})`
      };
      expenses.push(item);
      return { result: item, snapshot: [...expenses], activities };
    });

    if (outcome.missingActivity) {
      throw new Error(`404: Kegiatan riset dengan activityId ${input.activityId} tidak ditemukan.`);
    }

    return formatExpense(outcome.result, outcome.activities, outcome.snapshot, rateInfo.rates);
  },

  async deleteExpense({ id }, context) {
    if (!context || !context.user) {
      throw new Error('401: Token autentikasi Bearer wajib disertakan untuk menghapus pengeluaran.');
    }
    if (context.user.role !== 'admin') {
      throw new Error('403: Akses ditolak. Hanya role admin yang boleh menghapus pengeluaran.');
    }

    const [activities, rateInfo] = await Promise.all([
      storage.getActivities(),
      getPublicApis().getLiveRates()
    ]);

    const outcome = await storage.updateExpenses((expenses) => {
      const idx = expenses.findIndex((e) => e.id === id);
      if (idx === -1) return { commit: false, notFound: true };
      const [removed] = expenses.splice(idx, 1);
      return { result: removed, snapshot: [...expenses] };
    });

    if (outcome.notFound) {
      throw new Error(`404: Pengeluaran dengan id ${id} tidak ditemukan.`);
    }

    return formatExpense(outcome.result, activities, outcome.snapshot, rateInfo.rates);
  }
};

async function executeGraphQL(query, variables = null, contextValue = {}) {
  const limitErr = validateQueryLimits(query);
  if (limitErr) {
    return { errors: [{ message: limitErr }] };
  }
  return graphql({
    schema,
    source: query,
    rootValue,
    contextValue,
    variableValues: variables
  });
}

module.exports = {
  schema,
  executeGraphQL
};
