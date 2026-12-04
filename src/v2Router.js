const storage = require('./storage');
const { kirimJSON, kirimError, bacaBody } = require('./httpHelpers');
const { validasiActivityV2, validasiExpenseV2 } = require('./validators');
const { getSecurity, getPublicApis } = require('./moduleLoader');

function localTodayIso() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function buildCostObject(amount, currency, rates) {
  const conv = getPublicApis().konversiKeIDR(amount, currency, rates);
  return {
    originalAmount: amount,
    originalCurrency: (currency || 'IDR').toUpperCase(),
    convertedIDR: conv.nominalIDR,
    exchangeRateIDR: conv.kursPerSatuanIDR,
    formattedIDR: conv.formatRupiah
  };
}

function enrichExpense(exp, activities, rates) {
  const act = activities.find((a) => a.id === exp.activityId) || null;
  return {
    ...exp,
    cost: buildCostObject(exp.amount, exp.currency, rates),
    activity: act ? { id: act.id, title: act.title, location: act.location } : null
  };
}

function calculateFinancialSummary(activity, relatedExpenses, rates) {
  const totalSpentIDR = relatedExpenses.reduce((sum, exp) => {
    const conv = getPublicApis().konversiKeIDR(exp.amount, exp.currency, rates);
    return sum + (conv.nominalIDR || 0);
  }, 0);

  const budgetLimitIDR = Number(activity.budgetLimitIDR) || 0;
  const remainingBudgetIDR = budgetLimitIDR - totalSpentIDR;
  const utilizationPercent =
    budgetLimitIDR > 0 ? Number(((totalSpentIDR / budgetLimitIDR) * 100).toFixed(2)) : 0;

  let budgetStatus = 'AMAN';
  if (utilizationPercent > 100) {
    budgetStatus = 'MELEBIHI_BATAS';
  } else if (utilizationPercent >= 80) {
    budgetStatus = 'WASPADA';
  }

  return {
    totalSpentIDR,
    totalExpensesIDR: totalSpentIDR,
    totalExpensesFormatted: 'Rp ' + totalSpentIDR.toLocaleString('id-ID'),
    budgetLimitIDR,
    budgetLimitFormatted: 'Rp ' + budgetLimitIDR.toLocaleString('id-ID'),
    remainingBudgetIDR,
    remainingBudgetFormatted: 'Rp ' + remainingBudgetIDR.toLocaleString('id-ID'),
    utilizationPercent,
    budgetStatus
  };
}

async function handleV2Router(req, res, pathname, method, query) {
  const cleanPath = pathname.replace(/\/+$/, '') || '/';
  const parts = cleanPath.split('/').filter(Boolean); // ['v2', ...]

  // Rute /v2/activities
  if (parts[0] === 'v2' && parts[1] === 'activities') {
    // GET & POST /v2/activities
    if (parts.length === 2) {
      if (method === 'GET') {
        const [activities, expenses, ratesRes] = await Promise.all([
          storage.getActivities(),
          storage.getExpenses(),
          getPublicApis().getLiveRates()
        ]);
        const rates = ratesRes?.rates || ratesRes;

        let filtered = activities;
        if (query?.status) {
          filtered = filtered.filter(
            (a) => (a.status || '').toUpperCase() === query.status.toUpperCase()
          );
        }

        const data = await Promise.all(
          filtered.map(async (act) => {
            const actExpenses = expenses.filter((e) => e.activityId === act.id);
            const financialSummary = calculateFinancialSummary(act, actExpenses, rates);
            const currentWeather = await getPublicApis().getWeatherForecast(
              act.latitude,
              act.longitude
            );
            return {
              ...act,
              financialSummary,
              currentWeather,
              expenseCount: actExpenses.length
            };
          })
        );

        return kirimJSON(res, 200, { sukses: true, total: data.length, data });
      }

      if (method === 'POST') {
        const auth = getSecurity().requireAuth(req, ['admin']);
        if (!auth.ok) return kirimError(res, auth.status, auth.error);

        const body = await bacaBody(req);
        const validationError = validasiActivityV2(body, false);
        if (validationError) return kirimError(res, 400, validationError);

        const { result: newActivity } = await storage.updateActivities((activities) => {
          const item = {
            id: storage.nextId(activities),
            title: body.title.trim(),
            location: body.location.trim(),
            latitude: body.latitude ?? -0.836,
            longitude: body.longitude ?? 119.893,
            unit: body.unit || 'Fakultas Teknik Untad',
            leadResearcher: body.leadResearcher || (auth.user?.fullName || 'Peneliti FT Untad'),
            budgetLimitIDR: body.budgetLimitIDR,
            startDate: body.startDate || localTodayIso(),
            endDate: body.endDate || localTodayIso(),
            status: (body.status || 'PLANNED').toUpperCase(),
            description: body.description || ''
          };
          activities.push(item);
          return { result: item };
        });

        return kirimJSON(res, 201, {
          sukses: true,
          pesan: 'Kegiatan riset berhasil dibuat.',
          data: newActivity
        });
      }

      return kirimError(res, 405, `Metode ${method} tidak diizinkan pada /v2/activities.`);
    }

    // GET, PUT, DELETE /v2/activities/:id
    if (parts.length === 3) {
      const id = Number(parts[2]);
      if (!Number.isInteger(id) || id <= 0) {
        return kirimError(res, 400, 'ID kegiatan harus berupa bilangan bulat positif valid.');
      }

      if (method === 'GET') {
        const [activities, expenses, ratesRes] = await Promise.all([
          storage.getActivities(),
          storage.getExpenses(),
          getPublicApis().getLiveRates()
        ]);
        const activity = activities.find((a) => a.id === id);
        if (!activity) {
          return kirimError(res, 404, `Kegiatan riset dengan ID ${id} tidak ditemukan.`);
        }

        const rates = ratesRes?.rates || ratesRes;
        const actExpenses = expenses.filter((e) => e.activityId === id);
        const financialSummary = calculateFinancialSummary(activity, actExpenses, rates);
        const currentWeather = await getPublicApis().getWeatherForecast(
          activity.latitude,
          activity.longitude
        );
        const enrichedExpenses = actExpenses.map((e) => ({
          ...e,
          cost: buildCostObject(e.amount, e.currency, rates)
        }));

        return kirimJSON(res, 200, {
          sukses: true,
          data: {
            ...activity,
            financialSummary,
            currentWeather,
            expenses: enrichedExpenses
          }
        });
      }

      if (method === 'PUT') {
        const auth = getSecurity().requireAuth(req, ['admin']);
        if (!auth.ok) return kirimError(res, auth.status, auth.error);

        const body = await bacaBody(req);
        const validationError = validasiActivityV2(body, true);
        if (validationError) return kirimError(res, 400, validationError);

        const outcome = await storage.updateActivities((activities) => {
          const index = activities.findIndex((a) => a.id === id);
          if (index === -1) return { commit: false, notFound: true };

          activities[index] = {
            ...activities[index],
            ...(body.title !== undefined ? { title: body.title.trim() } : {}),
            ...(body.location !== undefined ? { location: body.location.trim() } : {}),
            ...(body.latitude !== undefined ? { latitude: body.latitude } : {}),
            ...(body.longitude !== undefined ? { longitude: body.longitude } : {}),
            ...(body.unit !== undefined ? { unit: body.unit } : {}),
            ...(body.leadResearcher !== undefined ? { leadResearcher: body.leadResearcher } : {}),
            ...(body.budgetLimitIDR !== undefined ? { budgetLimitIDR: body.budgetLimitIDR } : {}),
            ...(body.startDate !== undefined ? { startDate: body.startDate } : {}),
            ...(body.endDate !== undefined ? { endDate: body.endDate } : {}),
            ...(body.status !== undefined ? { status: body.status.toUpperCase() } : {}),
            ...(body.description !== undefined ? { description: body.description } : {})
          };
          return { result: activities[index] };
        });

        if (outcome.notFound) {
          return kirimError(res, 404, `Kegiatan riset dengan ID ${id} tidak ditemukan.`);
        }

        return kirimJSON(res, 200, {
          sukses: true,
          pesan: 'Kegiatan riset berhasil diperbarui.',
          data: outcome.result
        });
      }

      if (method === 'DELETE') {
        const auth = getSecurity().requireAuth(req, ['admin']);
        if (!auth.ok) return kirimError(res, auth.status, auth.error);

        const outcome = await storage.updateActivities(async (activities, ctx) => {
          const index = activities.findIndex((a) => a.id === id);
          if (index === -1) return { commit: false, notFound: true };

          const expenses = await ctx.getExpenses();
          const relatedExpenses = expenses.filter((e) => e.activityId === id);
          if (relatedExpenses.length > 0) {
            return { commit: false, conflictCount: relatedExpenses.length };
          }

          const [deleted] = activities.splice(index, 1);
          return { result: deleted };
        });

        if (outcome.notFound) {
          return kirimError(res, 404, `Kegiatan riset dengan ID ${id} tidak ditemukan.`);
        }
        if (outcome.conflictCount) {
          return kirimError(
            res,
            409,
            `Kegiatan tidak dapat dihapus karena masih memiliki ${outcome.conflictCount} catatan pengeluaran terkait. Hapus pengeluaran terlebih dahulu.`,
            { relatedExpenseCount: outcome.conflictCount }
          );
        }

        return kirimJSON(res, 200, {
          sukses: true,
          pesan: 'Kegiatan riset berhasil dihapus.',
          data: outcome.result
        });
      }

      return kirimError(res, 405, `Metode ${method} tidak diizinkan pada /v2/activities/:id.`);
    }
  }

  // Rute /v2/expenses
  if (parts[0] === 'v2' && parts[1] === 'expenses') {
    // GET /v2/expenses/summary
    if (parts.length === 3 && parts[2] === 'summary') {
      if (method !== 'GET') {
        return kirimError(res, 405, 'Endpoint /v2/expenses/summary hanya menerima metode GET.');
      }

      const [activities, expenses, ratesRes, untadWeather] = await Promise.all([
        storage.getActivities(),
        storage.getExpenses(),
        getPublicApis().getLiveRates(),
        getPublicApis().getWeatherForecast(-0.836, 119.893)
      ]);
      const rates = ratesRes?.rates || ratesRes;

      let totalSpentIDR = 0;
      const rekapPerKategori = {};
      for (const exp of expenses) {
        const conv = getPublicApis().konversiKeIDR(exp.amount, exp.currency, rates);
        const idr = conv.nominalIDR || 0;
        totalSpentIDR += idr;
        const cat = (exp.category || 'lainnya').toLowerCase();
        if (!rekapPerKategori[cat]) {
          rekapPerKategori[cat] = { totalIDR: 0, count: 0, formattedIDR: '' };
        }
        rekapPerKategori[cat].totalIDR += idr;
        rekapPerKategori[cat].count += 1;
      }
      for (const cat in rekapPerKategori) {
        rekapPerKategori[cat].formattedIDR =
          'Rp ' + rekapPerKategori[cat].totalIDR.toLocaleString('id-ID');
      }

      const rekapPerKegiatan = activities.map((act) => {
        const actExpenses = expenses.filter((e) => e.activityId === act.id);
        const fin = calculateFinancialSummary(act, actExpenses, rates);
        return {
          activityId: act.id,
          title: act.title,
          status: act.status,
          budgetLimitIDR: act.budgetLimitIDR,
          budgetLimitFormatted: fin.budgetLimitFormatted,
          totalSpentIDR: fin.totalSpentIDR,
          totalSpentFormatted: fin.totalExpensesFormatted,
          remainingBudgetIDR: fin.remainingBudgetIDR,
          remainingBudgetFormatted: fin.remainingBudgetFormatted,
          utilizationPercent: fin.utilizationPercent,
          budgetStatus: fin.budgetStatus,
          expenseCount: actExpenses.length
        };
      });

      const totalPlafonIDR = activities.reduce(
        (sum, a) => sum + (Number(a.budgetLimitIDR) || 0),
        0
      );
      const sisaAnggaranTotalIDR = totalPlafonIDR - totalSpentIDR;

      return kirimJSON(res, 200, {
        sukses: true,
        ringkasanUmum: {
          totalPengeluaranIDR: totalSpentIDR,
          totalPengeluaranFormatted: 'Rp ' + totalSpentIDR.toLocaleString('id-ID'),
          totalPlafonIDR,
          totalPlafonFormatted: 'Rp ' + totalPlafonIDR.toLocaleString('id-ID'),
          sisaAnggaranTotalIDR,
          sisaAnggaranTotalFormatted: 'Rp ' + sisaAnggaranTotalIDR.toLocaleString('id-ID'),
          totalKegiatan: activities.length,
          totalCatatanPengeluaran: expenses.length
        },
        rekapPerKategori,
        rekapPerKegiatan,
        sumberKurs: {
          provider: 'ExchangeRate-API',
          status: ratesRes?.status || 'ONLINE',
          sumber: ratesRes?.sumber || 'live_public_api',
          terakhirDiperbarui: ratesRes?.terakhirDiperbarui || new Date().toISOString()
        },
        cuacaAcuanUntad: {
          lokasi: 'Kampus Untad Tondo, Palu',
          koordinat: { latitude: -0.836, longitude: 119.893 },
          ...untadWeather
        }
      });
    }

    // GET & POST /v2/expenses
    if (parts.length === 2) {
      if (method === 'GET') {
        const [activities, expenses, ratesRes] = await Promise.all([
          storage.getActivities(),
          storage.getExpenses(),
          getPublicApis().getLiveRates()
        ]);
        const rates = ratesRes?.rates || ratesRes;

        let filtered = expenses;
        if (query?.activityId !== undefined) {
          const actIdNum = Number(query.activityId);
          if (!Number.isInteger(actIdNum) || actIdNum <= 0) {
            return kirimError(res, 400, 'Parameter query "activityId" harus berupa bilangan bulat positif.');
          }
          filtered = filtered.filter((e) => e.activityId === actIdNum);
        }
        if (query?.category) {
          filtered = filtered.filter(
            (e) => (e.category || '').toLowerCase() === query.category.toLowerCase()
          );
        }

        const data = filtered.map((exp) => enrichExpense(exp, activities, rates));

        return kirimJSON(res, 200, {
          sukses: true,
          total: data.length,
          exchangeRateSource: ratesRes?.sumber || 'live_public_api',
          data
        });
      }

      if (method === 'POST') {
        const auth = getSecurity().requireAuth(req, ['admin', 'mahasiswa']);
        if (!auth.ok) return kirimError(res, auth.status, auth.error);

        const body = await bacaBody(req);
        const validationError = validasiExpenseV2(body, false);
        if (validationError) return kirimError(res, 400, validationError);

        const ratesRes = await getPublicApis().getLiveRates();
        const rates = ratesRes?.rates || ratesRes;

        const submittedBy = auth.user
          ? `${auth.user.fullName} (${auth.user.identifier || auth.user.username})`
          : 'Mahasiswa FT Untad';

        const outcome = await storage.updateExpenses(async (expenses, ctx) => {
          const activities = await ctx.getActivities();
          if (!activities.some((a) => a.id === body.activityId)) {
            return { commit: false, missingActivity: true };
          }
          const item = {
            id: storage.nextId(expenses),
            activityId: body.activityId,
            title: body.title.trim(),
            category: body.category.toLowerCase(),
            amount: body.amount,
            currency: body.currency.toUpperCase(),
            date: body.date,
            notes: body.notes || '',
            submittedBy
          };
          expenses.push(item);
          return { result: item, activities };
        });

        if (outcome.missingActivity) {
          return kirimError(
            res,
            404,
            `Kegiatan riset dengan activityId ${body.activityId} tidak ditemukan.`
          );
        }

        return kirimJSON(res, 201, {
          sukses: true,
          pesan: 'Pengeluaran riset berhasil ditambahkan.',
          data: enrichExpense(outcome.result, outcome.activities, rates)
        });
      }

      return kirimError(res, 405, `Metode ${method} tidak diizinkan pada /v2/expenses.`);
    }

    // GET, PUT, DELETE /v2/expenses/:id
    if (parts.length === 3 && parts[2] !== 'summary') {
      const id = Number(parts[2]);
      if (!Number.isInteger(id) || id <= 0) {
        return kirimError(res, 400, 'ID pengeluaran harus berupa bilangan bulat positif valid.');
      }

      if (method === 'GET') {
        const [activities, expenses, ratesRes] = await Promise.all([
          storage.getActivities(),
          storage.getExpenses(),
          getPublicApis().getLiveRates()
        ]);
        const expense = expenses.find((e) => e.id === id);
        if (!expense) {
          return kirimError(res, 404, `Pengeluaran dengan ID ${id} tidak ditemukan.`);
        }

        const rates = ratesRes?.rates || ratesRes;

        return kirimJSON(res, 200, {
          sukses: true,
          data: enrichExpense(expense, activities, rates)
        });
      }

      if (method === 'PUT') {
        const auth = getSecurity().requireAuth(req, ['admin', 'mahasiswa']);
        if (!auth.ok) return kirimError(res, auth.status, auth.error);

        const body = await bacaBody(req);
        const validationError = validasiExpenseV2(body, true);
        if (validationError) return kirimError(res, 400, validationError);

        const ratesRes = await getPublicApis().getLiveRates();
        const rates = ratesRes?.rates || ratesRes;

        const outcome = await storage.updateExpenses(async (expenses, ctx) => {
          const activities = await ctx.getActivities();
          if (body.activityId !== undefined && !activities.some((a) => a.id === body.activityId)) {
            return { commit: false, missingActivity: true };
          }
          const index = expenses.findIndex((e) => e.id === id);
          if (index === -1) return { commit: false, notFound: true };

          expenses[index] = {
            ...expenses[index],
            ...(body.activityId !== undefined ? { activityId: body.activityId } : {}),
            ...(body.title !== undefined ? { title: body.title.trim() } : {}),
            ...(body.category !== undefined ? { category: body.category.toLowerCase() } : {}),
            ...(body.amount !== undefined ? { amount: body.amount } : {}),
            ...(body.currency !== undefined ? { currency: body.currency.toUpperCase() } : {}),
            ...(body.date !== undefined ? { date: body.date } : {}),
            ...(body.notes !== undefined ? { notes: body.notes } : {})
          };
          return { result: expenses[index], activities };
        });

        if (outcome.missingActivity) {
          return kirimError(
            res,
            404,
            `Kegiatan riset dengan activityId ${body.activityId} tidak ditemukan.`
          );
        }
        if (outcome.notFound) {
          return kirimError(res, 404, `Pengeluaran dengan ID ${id} tidak ditemukan.`);
        }

        return kirimJSON(res, 200, {
          sukses: true,
          pesan: 'Pengeluaran berhasil diperbarui.',
          data: enrichExpense(outcome.result, outcome.activities, rates)
        });
      }

      if (method === 'DELETE') {
        const auth = getSecurity().requireAuth(req, ['admin']);
        if (!auth.ok) return kirimError(res, auth.status, auth.error);

        const outcome = await storage.updateExpenses((expenses) => {
          const index = expenses.findIndex((e) => e.id === id);
          if (index === -1) return { commit: false, notFound: true };
          const [deleted] = expenses.splice(index, 1);
          return { result: deleted };
        });

        if (outcome.notFound) {
          return kirimError(res, 404, `Pengeluaran dengan ID ${id} tidak ditemukan.`);
        }

        return kirimJSON(res, 200, {
          sukses: true,
          pesan: 'Pengeluaran berhasil dihapus.',
          data: outcome.result
        });
      }

      return kirimError(res, 405, `Metode ${method} tidak diizinkan pada /v2/expenses/:id.`);
    }
  }

  return kirimError(res, 404, `Endpoint ${method} ${pathname} tidak ditemukan pada REST v2.`);
}

module.exports = {
  handleV2Router
};
