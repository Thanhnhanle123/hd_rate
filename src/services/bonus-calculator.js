const fail = message => { throw Object.assign(new Error(message), { status: 400 }); };
const finite = (v, label, min = 0, max = 1e12) => {
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) fail(`${label} không hợp lệ`);
  return n;
};
const integer = (v, label, min = 1, max = 120) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) fail(`${label} không hợp lệ`);
  return n;
};
const floorIndex = (value, thresholds) => {
  let i = -1;
  for (let j = 0; j < thresholds.length; j++) if (value >= thresholds[j]) i = j;
  return i;
};
const matrixIndex = (value, thresholds, na) => na ? thresholds.length + 1 : floorIndex(value, thresholds) + 1;
const round = n => Math.round(n);
const tenorIndexMC = tenor => tenor < 9 ? 0 : tenor > 18 ? 11 : tenor - 8;
const loanBand = (loan, thresholds) => Math.max(0, floorIndex(loan, thresholds));
const targetBonus = (target, actual, rules) => {
  const baseIndex = floorIndex(target, rules.baseThresholds);
  const base = baseIndex < 0 ? 0 : rules.baseRewards[baseIndex];
  const pct = target > 0 ? actual / target * 100 : 0;
  const achievedIndex = floorIndex(pct, rules.achievementThresholds);
  const multiplier = achievedIndex < 0 ? 0 : rules.achievementMultipliers[achievedIndex];
  return { targetAmount: target, actualAmount: actual, achievementPercent: round(pct * 100) / 100, baseReward: base, multiplier, reward: round(base * multiplier) };
};
export function targetAchievementPercentages(targets, actualByProduct) {
  const mcTarget = Number(targets.mc) || 0;
  const totalTarget = mcTarget + (Number(targets.dl) || 0);
  const mcSales = Number(actualByProduct.MC) || 0;
  const totalSales = mcSales + (Number(actualByProduct.DL) || 0);
  return {
    mainIndustryPercent: mcTarget > 0 ? mcSales / mcTarget * 100 : 0,
    totalPercent: totalTarget > 0 ? totalSales / totalTarget * 100 : 0
  };
}
function validateContracts(contracts, scheme) {
  if (!Array.isArray(contracts) || contracts.length < 1 || contracts.length > 500) fail('Cần nhập từ 1 đến 500 hợp đồng');
  return contracts.map((c, i) => {
    const group = String(c.group || '').toUpperCase();
    if (!(scheme === 'MC' ? ['A','B','C','D','E'] : ['A','B','C','D']).includes(group)) fail(`Nhóm hợp đồng dòng ${i + 1} không hợp lệ`);
    return {
      contractNo: String(c.contractNo || `HĐ-${i + 1}`).trim().slice(0, 80),
      group,
      disbursedAmount: finite(c.disbursedAmount, `Số tiền giải ngân dòng ${i + 1}`, 1, 1000000000),
      tenor: integer(c.tenor, `Kỳ hạn dòng ${i + 1}`),
      insured: Boolean(c.insured),
      holiday: scheme === 'MC' && Boolean(c.holiday)
    };
  });
}
function insuranceReward(config, amountVnd, tenor, scheme) {
  const loanMillion = amountVnd / 1000000;
  const row = loanBand(loanMillion, config.insurance.loanThresholds);
  if (scheme === 'MC') {
    const col = tenor >= 12 ? 1 : 0;
    return config.insurance.rewards[row][col];
  }
  const col = floorIndex(tenor, config.insurance.tenorThresholds);
  return col < 0 ? 0 : config.insurance.rewards[row][col];
}
function calculateMC(input, config) {
  const contracts = validateContracts(input.contracts, 'MC');
  const pr3NA = Boolean(input.pr3NA), pr6NA = Boolean(input.pr6NA);
  const pr3 = pr3NA ? 0 : finite(input.pr3, 'PR3', 0, 500);
  const pr6 = pr6NA ? 0 : finite(input.pr6, 'PR6', 0, 500);
  const row = matrixIndex(pr3, config.hsrr.pr3, pr3NA);
  const col = matrixIndex(pr6, config.hsrr.pr6, pr6NA);
  const hsrr = config.hsrr.values[row][col];
  const contractRows = contracts.map(c => {
    const index = tenorIndexMC(c.tenor);
    const baseRate = config.commission.rates[c.group][index];
    const rate = baseRate * (c.holiday ? config.commission.holidayMultiplier : 1);
    const salesBonus = round(c.disbursedAmount * rate / 100);
    const insuranceBonus = c.insured ? insuranceReward(config, c.disbursedAmount, c.tenor, 'MC') : 0;
    return { ...c, commissionRate: baseRate, appliedRate: rate, salesBonus, insuranceBonus };
  });
  const rawSales = contractRows.reduce((s, c) => s + c.salesBonus, 0);
  const A = round(rawSales * hsrr);
  const target = targetBonus(finite(input.targetAmount, 'Target MC', 0, 1000000), finite(input.actualAmount, 'Doanh số thực đạt MC', 0, 1000000), config.target);
  const C = contractRows.reduce((s, c) => s + c.insuranceBonus, 0);
  return {
    scheme: 'MC', formula: 'SI = A + B + C', components: { A, B: target.reward, C }, total: A + target.reward + C,
    details: { rawSales, hsrr, pr3: pr3NA ? 'N/A' : pr3, pr6: pr6NA ? 'N/A' : pr6, target }, contracts: contractRows
  };
}
function calculateDL(input, config) {
  const contracts = validateContracts(input.contracts, 'DL');
  const pr3NA = Boolean(input.pr3NA), pr6NA = Boolean(input.pr6NA);
  const pr3 = pr3NA ? 0 : finite(input.pr3, 'PR3', 0, 500);
  const pr6 = pr6NA ? 0 : finite(input.pr6, 'PR6', 0, 500);
  const row = matrixIndex(pr3, config.pr.pr3, pr3NA);
  const col = matrixIndex(pr6, config.pr.pr6, pr6NA);
  const prCoefficient = config.pr.values[row][col];
  const contractRows = contracts.map(c => {
    const index = floorIndex(c.tenor, config.commission.tenorThresholds) + 1;
    const rate = config.commission.rates[c.group][index];
    const salesBonus = round(c.disbursedAmount * rate / 100);
    const insuranceBonus = c.insured ? insuranceReward(config, c.disbursedAmount, c.tenor, 'DL') : 0;
    return { ...c, commissionRate: rate, appliedRate: rate, salesBonus, insuranceBonus };
  });
  const rawSales = contractRows.reduce((s, c) => s + c.salesBonus, 0);
  const target = targetBonus(finite(input.targetAmount, 'Chỉ tiêu DL', 0, 1000000), finite(input.actualAmount, 'Doanh số thực đạt DL', 0, 1000000), config.target);
  const A = round(rawSales * prCoefficient);
  const B = target.reward;
  const mainPercent = finite(input.mainIndustryPercent, '% target ngành hàng chính');
  const totalPercent = finite(input.totalPercent, '% target tổng');
  const industryRow = floorIndex(mainPercent, config.industry.mainThresholds) + 1;
  const industryCol = floorIndex(totalPercent, config.industry.totalThresholds) + 1;
  const industryCoefficient = config.industry.values[industryRow][industryCol];
  const C = round((A + B) * industryCoefficient);
  const D = contractRows.reduce((s, c) => s + c.insuranceBonus, 0);
  return {
    scheme: 'DL', formula: 'SI = (A + B) × C + D', components: { A, B, C, D }, total: C + D,
    details: { rawSales, prCoefficient, pr3: pr3NA ? 'N/A' : pr3, pr6: pr6NA ? 'N/A' : pr6, target, mainIndustryPercent: mainPercent, totalPercent, industryCoefficient },
    contracts: contractRows
  };
}
export function validateBonusConfig(config, scheme) {
  const arr = (value, length, label, min = 0, max = 1e12) => {
    if (!Array.isArray(value) || value.length !== length || value.some(x => !Number.isFinite(Number(x)) || Number(x) < min || Number(x) > max)) fail(`${label} không hợp lệ`);
  };
  const matrix = (value, rows, cols, label) => {
    if (!Array.isArray(value) || value.length !== rows || value.some(r => !Array.isArray(r) || r.length !== cols || r.some(x => !Number.isFinite(Number(x)) || Number(x) < 0))) fail(`${label} không hợp lệ`);
  };
  const ascending = (value, label) => {
    if (value.some((x, i) => i > 0 && Number(x) <= Number(value[i - 1]))) fail(`${label} phải tăng dần`);
  };
  if (!config || config.scheme !== scheme || typeof config.name !== 'string' || !config.commission || !config.target || !config.insurance) fail('Cấu hình scheme không hợp lệ');
  const c = config;
  if (scheme === 'MC') {
    for (const g of ['A','B','C','D','E']) arr(c.commission.rates?.[g], 12, `Tỷ lệ MC nhóm ${g}`, 0, 100);
    arr(c.hsrr?.pr3, 4, 'Ngưỡng PR3 MC', 0, 1000); arr(c.hsrr?.pr6, 2, 'Ngưỡng PR6 MC', 0, 1000); ascending(c.hsrr.pr3, 'Ngưỡng PR3 MC'); ascending(c.hsrr.pr6, 'Ngưỡng PR6 MC');
    matrix(c.hsrr?.values, 6, 4, 'Ma trận HSRR MC');
    arr(c.target.baseThresholds, 9, 'Ngưỡng target MC', 0, 1000000); ascending(c.target.baseThresholds, 'Ngưỡng target MC'); arr(c.target.baseRewards, 9, 'Mức thưởng target MC', 0, 1e12);
    arr(c.target.achievementThresholds, 8, 'Ngưỡng hoàn thành target MC', 0, 1000); ascending(c.target.achievementThresholds, 'Ngưỡng hoàn thành target MC'); arr(c.target.achievementMultipliers, 8, 'Hệ số target MC', 0, 100);
    arr(c.insurance.loanThresholds, 4, 'Ngưỡng bảo hiểm MC', 0, 1000000); ascending(c.insurance.loanThresholds, 'Ngưỡng bảo hiểm MC'); matrix(c.insurance.rewards, 4, 2, 'Bảng bảo hiểm MC');
    if (Number(c.commission.holidayMultiplier) !== 3) fail('Hệ số hợp đồng lễ MC phải bằng 3');
  } else if (scheme === 'DL') {
    for (const g of ['A','B','C','D']) arr(c.commission.rates?.[g], 5, `Tỷ lệ DL nhóm ${g}`, 0, 100);
    arr(c.commission.tenorThresholds, 4, 'Ngưỡng kỳ hạn DL', 1, 120); ascending(c.commission.tenorThresholds, 'Ngưỡng kỳ hạn DL');
    arr(c.pr?.pr3, 3, 'Ngưỡng PR3 DL', 0, 1000); arr(c.pr?.pr6, 3, 'Ngưỡng PR6 DL', 0, 1000); ascending(c.pr.pr3, 'Ngưỡng PR3 DL'); ascending(c.pr.pr6, 'Ngưỡng PR6 DL'); matrix(c.pr?.values, 5, 5, 'Ma trận PR3/PR6 DL');
    arr(c.target.baseThresholds, 9, 'Ngưỡng target DL', 0, 1000000); ascending(c.target.baseThresholds, 'Ngưỡng target DL'); arr(c.target.baseRewards, 9, 'Mức thưởng target DL', 0, 1e12);
    arr(c.target.achievementThresholds, 8, 'Ngưỡng hoàn thành target DL', 0, 1000); ascending(c.target.achievementThresholds, 'Ngưỡng hoàn thành target DL'); arr(c.target.achievementMultipliers, 8, 'Hệ số target DL', 0, 100);
    arr(c.industry?.mainThresholds, 4, 'Ngưỡng ngành hàng chính', 0, 1000); arr(c.industry?.totalThresholds, 4, 'Ngưỡng target tổng', 0, 1000); ascending(c.industry.mainThresholds, 'Ngưỡng ngành hàng chính'); ascending(c.industry.totalThresholds, 'Ngưỡng target tổng'); matrix(c.industry?.values, 5, 5, 'Ma trận ngành hàng DL');
    arr(c.insurance.loanThresholds, 4, 'Ngưỡng bảo hiểm DL', 0, 1000000); arr(c.insurance.tenorThresholds, 3, 'Ngưỡng kỳ hạn bảo hiểm DL', 1, 120); ascending(c.insurance.loanThresholds, 'Ngưỡng bảo hiểm DL'); ascending(c.insurance.tenorThresholds, 'Ngưỡng kỳ hạn bảo hiểm DL'); matrix(c.insurance.rewards, 4, 3, 'Bảng bảo hiểm DL');
  } else fail('Scheme không hợp lệ');
  return config;
}
export function calculateBonus(input, config) {
  const scheme = String(input.scheme || '').toUpperCase();
  validateBonusConfig(config, scheme);
  const period = String(input.period || '');
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) fail('Kỳ tính thưởng không hợp lệ');
  const result = scheme === 'MC' ? calculateMC(input, config) : calculateDL(input, config);
  return { ...result, period, calculatedAt: new Date().toISOString(), configVersion: input.configVersion || null };
}
