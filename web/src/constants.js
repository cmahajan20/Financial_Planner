export const PRESET_ITEMS = [
  'Sirocco Grande HL',
  'LIC',
  'NPS',
  'IDBI LIC Policy',
  'Tata AIA Term Insurance',
  'Tata AIA Loksh Policy',
  'Loksh Index Fund',
  'Bandhan ELSS',
  'PPF',
  'Monthly Contribution',
  'HDFC Smart Pension Plan',
  'APY',
  'ICICI CC Bill',
  'IndusInd CC Bill',
  'Loksh Monthly Account Transfer',
  'Sirocco Grande Maintenance',
  'Sirocco Grande HL Repay',
  'MISC',
  'M45 Plot Loan',
  'Personal Expense'
];

export const RECORD_TYPES = [
  'Expense',
  'Investment',
  'Loan Payment',
  'Loan Repayment'
];

export const RECORD_STATUSES = [
  'Done',
  'Auto',
  'Pending',
  'NA'
];

export const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
];

export const SHORT_MONTHS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'
];

const inrFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
});

export function formatINR(value) {
  const num = Number(value);
  return inrFormatter.format(Number.isFinite(num) ? num : 0);
}

export function roundMoney(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100) / 100;
}

export function sumMoney(items, getter) {
  let paise = 0;
  for (const item of items) {
    const val = Number(getter(item));
    if (Number.isFinite(val)) {
      paise += Math.round(val * 100);
    }
  }
  return paise / 100;
}

export function padMonth(month) {
  return String(month).padStart(2, '0');
}

export function makeRecordDate(year, month) {
  return `${year}-${padMonth(month)}-01`;
}

export function getPreviousYearMonth(year, month) {
  if (month === 1) {
    return { year: year - 1, month: 12 };
  }
  return { year, month: month - 1 };
}

export function getNextYearMonth(year, month) {
  if (month === 12) {
    return { year: year + 1, month: 1 };
  }
  return { year, month: month + 1 };
}

export function buildYearOptions(records, salaries, selectedYear) {
  const currentYear = new Date().getFullYear();
  const years = new Set();
  for (let y = currentYear - 2; y <= currentYear + 2; y++) {
    years.add(y);
  }
  years.add(selectedYear);
  for (const r of records) {
    if (Number.isInteger(r.budgetYear)) years.add(r.budgetYear);
  }
  for (const s of salaries) {
    if (Number.isInteger(s.budgetYear)) years.add(s.budgetYear);
  }
  return Array.from(years).sort((a, b) => b - a);
}

export function computeMonthlySummary(records, salaryAmount) {
  const expenses = sumMoney(records.filter((r) => r.type === 'Expense'), (r) => r.amount);
  const investments = sumMoney(records.filter((r) => r.type === 'Investment'), (r) => r.amount);
  const loanPayments = sumMoney(records.filter((r) => r.type === 'Loan Payment'), (r) => r.amount);
  const loanRepayments = sumMoney(records.filter((r) => r.type === 'Loan Repayment'), (r) => r.amount);
  const totalLoans = roundMoney(loanPayments + loanRepayments);
  const pending = sumMoney(records.filter((r) => r.status === 'Pending'), (r) => r.amount);
  const totalOutflow = roundMoney(expenses + investments + totalLoans);
  const salary = roundMoney(salaryAmount);
  const remaining = roundMoney(salary - totalOutflow);

  let insight = 'Set your monthly salary baseline to track allocation efficiency and runway.';
  let insightTone = 'neutral';

  if (salary > 0) {
    const debtRatio = (totalLoans / salary) * 100;
    const invRate = (investments / salary) * 100;
    const expRate = (expenses / salary) * 100;

    if (remaining < 0) {
      insight = `Alert: Total outflows exceed your monthly salary by ${formatINR(Math.abs(remaining))}. Review discretionary expenses or loan prepayments.`;
      insightTone = 'danger';
    } else if (debtRatio > 35) {
      insight = `Alert: Debt obligations consume ${debtRatio.toFixed(1)}% of monthly income (above the 35% guideline). Savings/investment rate is ${invRate.toFixed(1)}%.`;
      insightTone = 'warning';
    } else {
      insight = `Monthly allocations are balanced. Investments sit at ${invRate.toFixed(1)}%, debt at ${debtRatio.toFixed(1)}%, and living expenses at ${expRate.toFixed(1)}% of income.`;
      insightTone = 'success';
    }
  }

  return {
    salary,
    expenses,
    investments,
    loanPayments,
    loanRepayments,
    totalLoans,
    pending,
    totalOutflow,
    remaining,
    insight,
    insightTone
  };
}

export function computeAnnualSummary(yearRecords, yearSalaries) {
  const yearlySalarySum = sumMoney(yearSalaries, (s) => s.salaryAmount);
  const yearlyExpensesSum = sumMoney(yearRecords.filter((r) => r.type === 'Expense'), (r) => r.amount);
  const yearlyInvestmentsSum = sumMoney(yearRecords.filter((r) => r.type === 'Investment'), (r) => r.amount);
  const yearlyLoanPaymentsSum = sumMoney(yearRecords.filter((r) => r.type === 'Loan Payment'), (r) => r.amount);
  const yearlyLoanRepaymentsSum = sumMoney(yearRecords.filter((r) => r.type === 'Loan Repayment'), (r) => r.amount);
  const yearlyLoanSum = roundMoney(yearlyLoanPaymentsSum + yearlyLoanRepaymentsSum);
  const yearlyTotalOutflow = roundMoney(yearlyExpensesSum + yearlyInvestmentsSum + yearlyLoanSum);
  const yearlyNetRunway = roundMoney(yearlySalarySum - yearlyTotalOutflow);

  // Group by (expenseName, type) so items logged under two classifications are never mislabelled
  const grouped = new Map();
  for (const rec of yearRecords) {
    const key = `${rec.expenseName}\u0000${rec.type}`;
    const prev = grouped.get(key);
    if (prev) {
      prev.total = roundMoney(prev.total + Number(rec.amount || 0));
      prev.count += 1;
    } else {
      grouped.set(key, {
        expenseName: rec.expenseName,
        type: rec.type,
        total: roundMoney(rec.amount || 0),
        count: 1
      });
    }
  }

  const collatedItems = Array.from(grouped.values()).sort((a, b) => b.total - a.total);

  const monthlySeries = Array.from({ length: 12 }, (_, idx) => {
    const m = idx + 1;
    const mRecs = yearRecords.filter((r) => r.budgetMonth === m);
    const mSal = yearSalaries.find((s) => s.budgetMonth === m);
    return {
      month: m,
      label: SHORT_MONTHS[idx],
      salary: roundMoney(mSal?.salaryAmount || 0),
      expenses: sumMoney(mRecs.filter((r) => r.type === 'Expense'), (r) => r.amount),
      investments: sumMoney(mRecs.filter((r) => r.type === 'Investment'), (r) => r.amount),
      loans: sumMoney(
        mRecs.filter((r) => r.type === 'Loan Payment' || r.type === 'Loan Repayment'),
        (r) => r.amount
      )
    };
  });

  const suggestions = [];
  let healthScore = 0;
  let healthVerdict = 'AWAITING SALARY DATA';
  let verdictTone = 'neutral';

  if (yearlySalarySum > 0) {
    const invRate = (yearlyInvestmentsSum / yearlySalarySum) * 100;
    const debtRate = (yearlyLoanSum / yearlySalarySum) * 100;
    const expRate = (yearlyExpensesSum / yearlySalarySum) * 100;

    if (invRate >= 20) {
      healthScore += 1;
      suggestions.push({
        tone: 'success',
        title: 'Strong Investment Velocity',
        detail: `You invested ${invRate.toFixed(1)}% of annual income. Keep up the momentum!`
      });
    } else {
      suggestions.push({
        tone: 'warning',
        title: 'Boost Investments',
        detail: `Investment rate is ${invRate.toFixed(1)}%. Aim to increase SIPs/mutual funds toward 20–30%.`
      });
    }

    if (debtRate <= 35) {
      healthScore += 1;
      suggestions.push({
        tone: 'success',
        title: 'Healthy Debt Control',
        detail: `Debt/EMI consumes ${debtRate.toFixed(1)}% of income (within the 35% safe guideline).`
      });
    } else {
      suggestions.push({
        tone: 'danger',
        title: 'High Debt Exposure',
        detail: `Loans consume ${debtRate.toFixed(1)}% of annual income. Consider prioritizing extra prepayments.`
      });
    }

    if (expRate <= 50) {
      healthScore += 1;
      suggestions.push({
        tone: 'success',
        title: 'Disciplined Living Expenses',
        detail: `Living expenses are well-managed at ${expRate.toFixed(1)}% of earnings.`
      });
    } else {
      suggestions.push({
        tone: 'warning',
        title: 'Expense Optimization',
        detail: `Living expenses take ${expRate.toFixed(1)}% of income. Review your top recurring items.`
      });
    }

    if (healthScore === 3) {
      healthVerdict = 'ON TRACK';
      verdictTone = 'success';
    } else if (healthScore === 2) {
      healthVerdict = 'NEEDS MINOR TWEAKS';
      verdictTone = 'warning';
    } else {
      healthVerdict = 'NEEDS ATTENTION';
      verdictTone = 'danger';
    }
  } else {
    suggestions.push({
      tone: 'neutral',
      title: 'Add Salary Baselines',
      detail: 'Enter monthly salary baselines on the Monthly Tracker to generate your automated health score and insights.'
    });
  }

  return {
    yearlySalarySum,
    yearlyExpensesSum,
    yearlyInvestmentsSum,
    yearlyLoanPaymentsSum,
    yearlyLoanRepaymentsSum,
    yearlyLoanSum,
    yearlyTotalOutflow,
    yearlyNetRunway,
    collatedItems,
    monthlySeries,
    suggestions,
    healthScore,
    healthVerdict,
    verdictTone
  };
}

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function csvCell(value) {
  const s = String(value ?? '');
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function downloadCsv(filename, rows) {
  const content = rows.map((row) => row.map(csvCell).join(',')).join('\r\n');
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
