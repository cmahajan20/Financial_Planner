import {
  collection,
  query,
  where,
  onSnapshot,
  addDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  doc,
  writeBatch,
  serverTimestamp
} from 'firebase/firestore';
import {
  Chart,
  DoughnutController,
  ArcElement,
  BarController,
  BarElement,
  CategoryScale,
  LinearScale,
  Tooltip,
  Legend
} from 'chart.js';
import {
  db,
  auth,
  standaloneUrl,
  OperationType,
  handleFirestoreError,
  isEmbeddedContext,
  isPopupFallbackError,
  signInWithGoogle,
  signOutUser,
  onAuthStateChanged
} from './firebase.js';
import {
  PRESET_ITEMS,
  RECORD_TYPES,
  RECORD_STATUSES,
  MONTH_NAMES,
  formatINR,
  roundMoney,
  padMonth,
  makeRecordDate,
  getPreviousYearMonth,
  getNextYearMonth,
  buildYearOptions,
  computeMonthlySummary,
  computeAnnualSummary,
  escapeHtml,
  downloadCsv
} from './constants.js';

Chart.register(
  DoughnutController,
  ArcElement,
  BarController,
  BarElement,
  CategoryScale,
  LinearScale,
  Tooltip,
  Legend
);

const now = new Date();

const state = {
  user: null,
  authResolved: false,
  activeTab: 'monthly',
  selectedYear: now.getFullYear(),
  selectedMonth: now.getMonth() + 1,
  records: [],
  salaries: [],
  loadingData: false,
  busyAction: false,
  editingId: null,
  form: createEmptyForm(now.getFullYear(), now.getMonth() + 1),
  searchQuery: '',
  filterType: 'ALL',
  filterStatus: 'ALL',
  confirmModal: null,
  authFallbackVisible: isEmbeddedContext(),
  bannerError: '',
  toast: null
};

let unsubRecords = null;
let unsubSalaries = null;
let toastTimer = null;
let donutChart = null;
let annualBarChart = null;

function createEmptyForm(year, month) {
  return {
    expenseName: '',
    amount: '',
    bank: '',
    type: 'Expense',
    status: 'Pending',
    fundName: '',
    customDate: `${year}-${padMonth(month)}`
  };
}

function showToast(message, tone = 'info') {
  state.toast = { message, tone };
  renderToast();
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    state.toast = null;
    renderToast();
  }, 3600);
}

function renderToast() {
  const existing = document.querySelector('.toast');
  if (existing) existing.remove();
  if (!state.toast) return;
  const el = document.createElement('div');
  el.className = `toast toast-${state.toast.tone}`;
  el.textContent = state.toast.message;
  document.body.appendChild(el);
}

function detachListeners() {
  if (unsubRecords) {
    unsubRecords();
    unsubRecords = null;
  }
  if (unsubSalaries) {
    unsubSalaries();
    unsubSalaries = null;
  }
}

function attachListeners(user) {
  detachListeners();
  state.loadingData = true;
  state.bannerError = '';
  let recordsLoaded = false;
  let salariesLoaded = false;

  const markLoaded = () => {
    if (recordsLoaded && salariesLoaded) {
      state.loadingData = false;
      render();
    }
  };

  const recordsQ = query(collection(db, 'records'), where('ownerId', '==', user.uid));
  unsubRecords = onSnapshot(
    recordsQ,
    (snapshot) => {
      state.records = snapshot.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .sort((a, b) => {
          const cmp = String(b.recordDate || '').localeCompare(String(a.recordDate || ''));
          if (cmp !== 0) return cmp;
          return String(a.expenseName || '').localeCompare(String(b.expenseName || ''));
        });
      recordsLoaded = true;
      markLoaded();
      if (salariesLoaded) render();
    },
    (err) => {
      handleFirestoreError(err, OperationType.LIST, 'records');
      state.loadingData = false;
      state.bannerError = 'Unable to load your entries right now. Please refresh or sign in again.';
      render();
    }
  );

  const salariesQ = query(collection(db, 'salaries'), where('ownerId', '==', user.uid));
  unsubSalaries = onSnapshot(
    salariesQ,
    (snapshot) => {
      state.salaries = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
      salariesLoaded = true;
      markLoaded();
      if (recordsLoaded) render();
    },
    (err) => {
      handleFirestoreError(err, OperationType.LIST, 'salaries');
      state.loadingData = false;
      state.bannerError = 'Unable to load your monthly salary baselines right now.';
      render();
    }
  );
}

onAuthStateChanged(auth, (user) => {
  state.user = user;
  state.authResolved = true;
  if (user) {
    state.bannerError = '';
    attachListeners(user);
  } else {
    detachListeners();
    state.records = [];
    state.salaries = [];
    state.editingId = null;
    state.loadingData = false;
  }
  render();
});

async function ensureSignedIn() {
  if (auth.currentUser) return auth.currentUser;
  try {
    const user = await signInWithGoogle();
    if (user) {
      state.authFallbackVisible = false;
      state.bannerError = '';
      showToast(`Signed in as ${user.displayName || user.email}`, 'success');
    }
    return user;
  } catch (err) {
    if (isPopupFallbackError(err)) {
      state.authFallbackVisible = true;
      state.bannerError = 'Sign-in popup could not complete in this view. Open the app in a browser tab to sign in.';
    } else {
      state.bannerError = err?.message || 'Sign-in failed. Please try again.';
    }
    render();
    return null;
  }
}

function getMonthRecords(year, month) {
  return state.records.filter((r) => r.budgetYear === year && r.budgetMonth === month);
}

function getMonthSalary(year, month) {
  const row = state.salaries.find((s) => s.budgetYear === year && s.budgetMonth === month);
  return row ? roundMoney(row.salaryAmount) : 0;
}

function getTypeBadgeClass(type) {
  switch (type) {
    case 'Investment': return 'badge badge-investment';
    case 'Loan Payment': return 'badge badge-loan-payment';
    case 'Loan Repayment': return 'badge badge-loan-repayment';
    default: return 'badge badge-expense';
  }
}

function getStatusBadgeMeta(status) {
  switch (status) {
    case 'Done': return { cls: 'badge status-btn status-done', label: '✓ Done' };
    case 'Auto': return { cls: 'badge status-btn status-auto', label: '⚡ Auto' };
    case 'Pending': return { cls: 'badge status-btn status-pending', label: '⏳ Pending' };
    default: return { cls: 'badge status-btn status-na', label: status || 'NA' };
  }
}

function parseCustomDate(value) {
  const match = /^([0-9]{4})-(0[1-9]|1[0-2])$/.exec(String(value || '').trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (year < 2000 || year > 2100) return null;
  return { year, month };
}

function getFilteredMonthRecords(records) {
  const q = state.searchQuery.trim().toLowerCase();
  return records.filter((rec) => {
    if (state.filterType !== 'ALL' && rec.type !== state.filterType) return false;
    if (state.filterStatus !== 'ALL' && rec.status !== state.filterStatus) return false;
    if (q) {
      const hay = `${rec.expenseName || ''} ${rec.bank || ''} ${rec.fundName || ''} ${rec.type || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

async function handleSaveSalary(amountRaw) {
  const parsed = Number(amountRaw);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1000000000) {
    showToast('Enter a valid non-negative salary amount.', 'error');
    return;
  }

  const user = await ensureSignedIn();
  if (!user) return;

  state.busyAction = true;
  render();
  const docId = `${user.uid}_${state.selectedYear}_${state.selectedMonth}`;
  const path = `salaries/${docId}`;
  try {
    await setDoc(doc(db, 'salaries', docId), {
      ownerId: user.uid,
      budgetYear: state.selectedYear,
      budgetMonth: state.selectedMonth,
      salaryAmount: roundMoney(parsed),
      updatedAt: serverTimestamp()
    });
    showToast(`Salary updated for ${MONTH_NAMES[state.selectedMonth - 1]} ${state.selectedYear}.`, 'success');
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
    showToast('Could not save salary baseline. Please try again.', 'error');
  } finally {
    state.busyAction = false;
    render();
  }
}

async function handleSaveRecord(formData) {
  const expenseName = String(formData.expenseName || '').trim();
  const amount = roundMoney(formData.amount);
  const bank = String(formData.bank || '').trim();
  const type = String(formData.type || 'Expense');
  const status = String(formData.status || 'Pending');
  const fundName = String(formData.fundName || '').trim();
  const parsedDate = parseCustomDate(formData.customDate);

  if (!expenseName || expenseName.length > 120) {
    showToast('Please enter an item description (1–120 characters).', 'error');
    return;
  }
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1000000000) {
    showToast('Please enter a positive amount.', 'error');
    return;
  }
  if (bank.length > 60) {
    showToast('Bank label must be 60 characters or fewer.', 'error');
    return;
  }
  if (fundName.length > 120) {
    showToast('Fund/SIP label must be 120 characters or fewer.', 'error');
    return;
  }
  if (!RECORD_TYPES.includes(type) || !RECORD_STATUSES.includes(status)) {
    showToast('Invalid classification or status selected.', 'error');
    return;
  }
  if (!parsedDate) {
    showToast('Please pick a valid month (2000–2100).', 'error');
    return;
  }

  const user = await ensureSignedIn();
  if (!user) return;

  const { year, month } = parsedDate;
  const recordDate = makeRecordDate(year, month);
  const payload = {
    expenseName,
    amount,
    bank,
    type,
    status,
    fundName,
    budgetYear: year,
    budgetMonth: month,
    recordDate,
    updatedAt: serverTimestamp()
  };

  state.busyAction = true;
  render();

  try {
    if (state.editingId) {
      await updateDoc(doc(db, 'records', state.editingId), payload);
      showToast('Entry updated.', 'success');
    } else {
      await addDoc(collection(db, 'records'), {
        ownerId: user.uid,
        ...payload,
        createdAt: serverTimestamp()
      });
      showToast('Entry added.', 'success');
    }
    state.selectedYear = year;
    state.selectedMonth = month;
    state.editingId = null;
    state.form = createEmptyForm(year, month);
  } catch (err) {
    const op = state.editingId ? OperationType.UPDATE : OperationType.CREATE;
    handleFirestoreError(err, op, state.editingId ? `records/${state.editingId}` : 'records');
    showToast('Could not save entry. Please try again.', 'error');
  } finally {
    state.busyAction = false;
    render();
  }
}

async function handleCycleStatus(rec) {
  const user = await ensureSignedIn();
  if (!user) return;
  const idx = RECORD_STATUSES.indexOf(rec.status);
  const nextStatus = RECORD_STATUSES[(idx + 1) % RECORD_STATUSES.length];
  try {
    await updateDoc(doc(db, 'records', rec.id), {
      status: nextStatus,
      updatedAt: serverTimestamp()
    });
    showToast(`Marked "${rec.expenseName}" as ${nextStatus}.`, 'info');
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `records/${rec.id}`);
    showToast('Could not update status.', 'error');
  }
}

async function handleDeleteConfirmed(rec) {
  const user = await ensureSignedIn();
  if (!user) return;
  state.busyAction = true;
  state.confirmModal = null;
  render();
  try {
    await deleteDoc(doc(db, 'records', rec.id));
    if (state.editingId === rec.id) {
      state.editingId = null;
      state.form = createEmptyForm(state.selectedYear, state.selectedMonth);
    }
    showToast(`Removed "${rec.expenseName}".`, 'success');
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `records/${rec.id}`);
    showToast('Could not delete entry.', 'error');
  } finally {
    state.busyAction = false;
    render();
  }
}

async function executeCopyPreviousMonth() {
  const user = await ensureSignedIn();
  if (!user) return;
  state.confirmModal = null;

  const prev = getPreviousYearMonth(state.selectedYear, state.selectedMonth);
  const prevRecords = getMonthRecords(prev.year, prev.month);
  const prevSalary = getMonthSalary(prev.year, prev.month);
  const currentSalary = getMonthSalary(state.selectedYear, state.selectedMonth);

  if (prevRecords.length === 0 && prevSalary <= 0) {
    showToast(`No entries or salary found for ${MONTH_NAMES[prev.month - 1]} ${prev.year}.`, 'error');
    render();
    return;
  }

  state.busyAction = true;
  render();

  try {
    const batch = writeBatch(db);
    const targetDate = makeRecordDate(state.selectedYear, state.selectedMonth);

    for (const rec of prevRecords) {
      const ref = doc(collection(db, 'records'));
      batch.set(ref, {
        ownerId: user.uid,
        expenseName: rec.expenseName,
        amount: roundMoney(rec.amount),
        bank: rec.bank || '',
        type: RECORD_TYPES.includes(rec.type) ? rec.type : 'Expense',
        status: 'Pending',
        fundName: rec.fundName || '',
        budgetYear: state.selectedYear,
        budgetMonth: state.selectedMonth,
        recordDate: targetDate,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
    }

    if (currentSalary === 0 && prevSalary > 0) {
      const salId = `${user.uid}_${state.selectedYear}_${state.selectedMonth}`;
      batch.set(doc(db, 'salaries', salId), {
        ownerId: user.uid,
        budgetYear: state.selectedYear,
        budgetMonth: state.selectedMonth,
        salaryAmount: prevSalary,
        updatedAt: serverTimestamp()
      });
    }

    await batch.commit();
    const copiedSalMsg = currentSalary === 0 && prevSalary > 0 ? ' and salary baseline' : '';
    showToast(`Copied ${prevRecords.length} entries${copiedSalMsg} from ${MONTH_NAMES[prev.month - 1]} ${prev.year}.`, 'success');
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'records');
    showToast('Could not copy previous month entries.', 'error');
  } finally {
    state.busyAction = false;
    render();
  }
}

function promptCopyPreviousMonth() {
  const prev = getPreviousYearMonth(state.selectedYear, state.selectedMonth);
  const existingCount = getMonthRecords(state.selectedYear, state.selectedMonth).length;
  const warningExtra = existingCount > 0
    ? ` Note: this month already has ${existingCount} logged ${existingCount === 1 ? 'entry' : 'entries'}, so copying will add duplicates.`
    : '';
  state.confirmModal = {
    title: 'Copy Previous Month',
    message: `Copy all entries from ${MONTH_NAMES[prev.month - 1]} ${prev.year} into ${MONTH_NAMES[state.selectedMonth - 1]} ${state.selectedYear} with status set to Pending? If no salary is set yet for this month, last month's salary will also be copied.${warningExtra}`,
    confirmLabel: 'Copy Entries',
    confirmClass: 'btn-primary',
    onConfirm: executeCopyPreviousMonth
  };
  render();
}

function exportMonthlyCsv() {
  const records = getMonthRecords(state.selectedYear, state.selectedMonth);
  const rows = [
    ['Date', 'Item Description', 'Amount (INR)', 'Bank', 'Classification', 'Status', 'Fund / SIP']
  ];
  for (const r of records) {
    rows.push([
      r.recordDate || makeRecordDate(r.budgetYear, r.budgetMonth),
      r.expenseName,
      roundMoney(r.amount).toFixed(2),
      r.bank || '',
      r.type,
      r.status,
      r.fundName || ''
    ]);
  }
  downloadCsv(`budget-${state.selectedYear}-${padMonth(state.selectedMonth)}.csv`, rows);
}

function exportAnnualCsv() {
  const yearRecords = state.records.filter((r) => r.budgetYear === state.selectedYear);
  const rows = [
    ['Date', 'Month', 'Item Description', 'Amount (INR)', 'Bank', 'Classification', 'Status', 'Fund / SIP']
  ];
  for (const r of yearRecords) {
    rows.push([
      r.recordDate || makeRecordDate(r.budgetYear, r.budgetMonth),
      MONTH_NAMES[(r.budgetMonth || 1) - 1] || '',
      r.expenseName,
      roundMoney(r.amount).toFixed(2),
      r.bank || '',
      r.type,
      r.status,
      r.fundName || ''
    ]);
  }
  downloadCsv(`budget-annual-${state.selectedYear}.csv`, rows);
}

function destroyCharts() {
  if (donutChart) {
    donutChart.destroy();
    donutChart = null;
  }
  if (annualBarChart) {
    annualBarChart.destroy();
    annualBarChart = null;
  }
}

function renderMonthlyChart(summary) {
  const canvas = document.getElementById('ratioChart');
  if (!canvas) return;
  if (donutChart) {
    donutChart.destroy();
    donutChart = null;
  }
  const values = [summary.expenses, summary.investments, summary.loanPayments, summary.loanRepayments];
  const hasData = values.some((v) => v > 0);
  donutChart = new Chart(canvas.getContext('2d'), {
    type: 'doughnut',
    data: {
      labels: ['Expenses', 'Investments', 'Loan Payments', 'Loan Repayments'],
      datasets: [{
        data: hasData ? values : [1],
        backgroundColor: hasData
          ? ['#dc2626', '#16a34a', '#f59e0b', '#0284c7']
          : ['#e2e8f0'],
        borderWidth: 2,
        borderColor: '#ffffff',
        hoverOffset: hasData ? 6 : 0
      }]
    },
    options: {
      cutout: '62%',
      responsive: true,
      maintainAspectRatio: true,
      plugins: {
        legend: { display: false },
        tooltip: {
          enabled: hasData,
          callbacks: {
            label(context) {
              const value = context.raw || 0;
              const total = context.dataset.data.reduce((acc, v) => acc + v, 0);
              const pct = total > 0 ? ((value / total) * 100).toFixed(1) : '0.0';
              return ` ${context.label}: ${formatINR(value)} (${pct}%)`;
            }
          }
        }
      }
    }
  });
}

function renderAnnualChart(annual) {
  const canvas = document.getElementById('annualBarChart');
  if (!canvas) return;
  if (annualBarChart) {
    annualBarChart.destroy();
    annualBarChart = null;
  }
  annualBarChart = new Chart(canvas.getContext('2d'), {
    type: 'bar',
    data: {
      labels: annual.monthlySeries.map((m) => m.label),
      datasets: [
        {
          label: 'Salary',
          data: annual.monthlySeries.map((m) => m.salary),
          backgroundColor: 'rgba(37, 99, 235, 0.28)',
          borderColor: '#2563eb',
          borderWidth: 1.5,
          borderRadius: 4
        },
        {
          label: 'Expenses',
          data: annual.monthlySeries.map((m) => m.expenses),
          backgroundColor: '#dc2626',
          borderRadius: 4,
          stack: 'outflow'
        },
        {
          label: 'Investments',
          data: annual.monthlySeries.map((m) => m.investments),
          backgroundColor: '#16a34a',
          borderRadius: 4,
          stack: 'outflow'
        },
        {
          label: 'Loans / EMIs',
          data: annual.monthlySeries.map((m) => m.loans),
          backgroundColor: '#f59e0b',
          borderRadius: 4,
          stack: 'outflow'
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: {
          position: 'bottom',
          labels: { boxWidth: 12, font: { family: 'Inter', size: 12 } }
        },
        tooltip: {
          callbacks: {
            label(context) {
              return ` ${context.dataset.label}: ${formatINR(context.raw || 0)}`;
            }
          }
        }
      },
      scales: {
        y: {
          beginAtZero: true,
          ticks: {
            callback(value) {
              return '₹' + Number(value).toLocaleString('en-IN');
            }
          }
        }
      }
    }
  });
}

function renderHeader() {
  const user = state.user;
  let authHtml = '';

  if (user) {
    const initial = (user.displayName || user.email || 'U').slice(0, 1).toUpperCase();
    const avatar = user.photoURL
      ? `<img class="user-avatar" src="${escapeHtml(user.photoURL)}" alt="" referrerpolicy="no-referrer" />`
      : `<span class="user-avatar">${escapeHtml(initial)}</span>`;
    authHtml = `
      <div class="user-pill">
        ${avatar}
        <span>${escapeHtml(user.displayName || user.email || 'Account')}</span>
      </div>
      <button type="button" class="btn btn-outline btn-sm" id="btnSignOut">Sign out</button>
    `;
  } else {
    authHtml = `
      <button type="button" class="btn btn-google" id="btnSignIn">
        <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
          <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z"/>
          <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
          <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18A11 11 0 0 0 1 12c0 1.78.43 3.45 1.18 4.93l3.66-2.84z"/>
          <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/>
        </svg>
        Sign in with Google
      </button>
    `;
  }

  return `
    <header class="topbar">
      <div class="brand">
        <div class="brand-mark">₹</div>
        <div>
          <h1>Financial Planner</h1>
          <p>Personal Budget, Investments &amp; Loan Tracker</p>
        </div>
      </div>
      <div class="auth-area">${authHtml}</div>
    </header>
    <nav class="nav-tabs" aria-label="Primary views">
      <button type="button" class="nav-tab ${state.activeTab === 'monthly' ? 'active' : ''}" data-tab="monthly">
        📅 Monthly Tracker &amp; Entry Logging
      </button>
      <button type="button" class="nav-tab ${state.activeTab === 'annual' ? 'active' : ''}" data-tab="annual">
        📊 Annual Reporting &amp; Advisory
      </button>
    </nav>
  `;
}

function renderBanners() {
  const parts = [];
  if (state.authResolved && !state.user) {
    parts.push(`
      <div class="banner banner-info">
        <span>Sign in with your Google account to save entries, sync across devices, and keep your financial records private.</span>
        ${state.authFallbackVisible ? `<a class="btn btn-sm btn-primary" href="${escapeHtml(standaloneUrl.toString())}" target="_blank" rel="noopener noreferrer">Open in Browser to Sign In</a>` : ''}
      </div>
    `);
  }
  if (state.bannerError) {
    parts.push(`
      <div class="banner banner-danger" role="alert">
        <span>${escapeHtml(state.bannerError)}</span>
        ${state.authFallbackVisible ? `<a class="btn btn-sm btn-danger" href="${escapeHtml(standaloneUrl.toString())}" target="_blank" rel="noopener noreferrer">Open in Browser to Sign In</a>` : ''}
      </div>
    `);
  }
  return parts.join('');
}

function renderMonthlyView() {
  const yearOptions = buildYearOptions(state.records, state.salaries, state.selectedYear);
  const monthRecords = getMonthRecords(state.selectedYear, state.selectedMonth);
  const filteredRecords = getFilteredMonthRecords(monthRecords);
  const salaryAmount = getMonthSalary(state.selectedYear, state.selectedMonth);
  const summary = computeMonthlySummary(monthRecords, salaryAmount);

  const pct = (part) => summary.totalOutflow > 0
    ? `${((part / summary.totalOutflow) * 100).toFixed(1)}%`
    : '0.0%';

  const isEditing = Boolean(state.editingId);

  return `
    <div class="grid-controls">
      <div class="card">
        <div class="inline-row">
          <span class="control-label">Statement Period:</span>
          <button type="button" class="btn btn-outline btn-sm btn-icon" id="btnPrevMonth" title="Previous month" aria-label="Previous month">◀</button>
          <select id="selectYear" class="select select-sm" aria-label="Year">
            ${yearOptions.map((y) => `<option value="${y}" ${y === state.selectedYear ? 'selected' : ''}>${y}</option>`).join('')}
          </select>
          <select id="selectMonth" class="select select-sm" aria-label="Month">
            ${MONTH_NAMES.map((name, i) => `<option value="${i + 1}" ${i + 1 === state.selectedMonth ? 'selected' : ''}>${name}</option>`).join('')}
          </select>
          <button type="button" class="btn btn-outline btn-sm btn-icon" id="btnNextMonth" title="Next month" aria-label="Next month">▶</button>
        </div>
      </div>

      <div class="card card-accent-primary">
        <form id="salaryForm" class="inline-row">
          <label class="control-label" for="salaryInput">Monthly Salary Received (₹):</label>
          <input id="salaryInput" type="number" step="0.01" min="0" max="1000000000" class="input input-sm" style="flex: 1 1 130px;" value="${salaryAmount > 0 ? salaryAmount : ''}" placeholder="0.00" required />
          <button type="submit" class="btn btn-success btn-sm" ${state.busyAction ? 'disabled' : ''}>Update Salary</button>
        </form>
      </div>
    </div>

    <div class="grid-kpis">
      <div class="card kpi-card card-accent-primary">
        <div class="kpi-label">Monthly Salary Pool</div>
        <div class="kpi-value">${formatINR(summary.salary)}</div>
        <div class="kpi-sub ${summary.remaining >= 0 ? 'text-success' : 'text-danger'}">
          Remaining: ${formatINR(summary.remaining)}
        </div>
      </div>
      <div class="card kpi-card card-accent-danger">
        <div class="kpi-label">General Expenses</div>
        <div class="kpi-value text-danger">${formatINR(summary.expenses)}</div>
        <div class="kpi-sub">${pct(summary.expenses)} of outflows</div>
      </div>
      <div class="card kpi-card card-accent-success">
        <div class="kpi-label">Investments Logged</div>
        <div class="kpi-value text-success">${formatINR(summary.investments)}</div>
        <div class="kpi-sub">${pct(summary.investments)} of outflows</div>
      </div>
      <div class="card kpi-card card-accent-warning">
        <div class="kpi-label">Loan Tracks (EMI)</div>
        <div class="kpi-value text-warning">${formatINR(summary.totalLoans)}</div>
        <div class="kpi-sub">${pct(summary.totalLoans)} of outflows</div>
      </div>
      <div class="card kpi-card card-accent-slate">
        <div class="kpi-label">Action Pending</div>
        <div class="kpi-value">${formatINR(summary.pending)}</div>
        <div class="kpi-sub">${monthRecords.filter((r) => r.status === 'Pending').length} pending items</div>
      </div>
    </div>

    <div class="grid-two">
      <div class="card">
        <h2 class="card-title">📊 Monthly Outflow Breakdown</h2>
        <div class="chart-split">
          <div class="donut-box">
            <canvas id="ratioChart"></canvas>
          </div>
          <ul class="legend-list">
            <li class="legend-item">
              <span class="legend-left"><span class="swatch" style="background:#dc2626"></span>Expenses</span>
              <span class="text-muted num">${pct(summary.expenses)}</span>
            </li>
            <li class="legend-item">
              <span class="legend-left"><span class="swatch" style="background:#16a34a"></span>Investments</span>
              <span class="text-muted num">${pct(summary.investments)}</span>
            </li>
            <li class="legend-item">
              <span class="legend-left"><span class="swatch" style="background:#f59e0b"></span>Loan Payments</span>
              <span class="text-muted num">${pct(summary.loanPayments)}</span>
            </li>
            <li class="legend-item">
              <span class="legend-left"><span class="swatch" style="background:#0284c7"></span>Loan Repayments</span>
              <span class="text-muted num">${pct(summary.loanRepayments)}</span>
            </li>
          </ul>
        </div>
      </div>

      <div class="card card-dark">
        <h2 class="card-title">💡 Monthly Engine Parameters</h2>
        <p class="insight-text">${escapeHtml(summary.insight)}</p>
        <span class="insight-pill insight-pill-${summary.insightTone}">
          ${summary.insightTone === 'success' ? 'Healthy balance'
            : summary.insightTone === 'warning' ? 'Watch debt ratio'
            : summary.insightTone === 'danger' ? 'Over budget'
            : 'Baseline needed'}
        </span>
      </div>
    </div>

    <section class="card section-gap ${isEditing ? 'card-editing' : ''}">
      <h2 class="card-title">${isEditing ? '✏️ Modify Log Entry' : 'Log Entry Tracking'}</h2>
      <form id="entryForm" class="entry-form">
        <div class="field col-4">
          <label for="expenseNameInput">Item Description (pick preset or type custom)</label>
          <input id="expenseNameInput" list="presetItemsList" type="text" maxlength="120" class="input" value="${escapeHtml(state.form.expenseName)}" placeholder="Select or type item description" required />
          <datalist id="presetItemsList">
            ${PRESET_ITEMS.map((item) => `<option value="${escapeHtml(item)}"></option>`).join('')}
          </datalist>
        </div>

        <div class="field col-2">
          <label for="amountInput">Amount (₹)</label>
          <input id="amountInput" type="number" step="0.01" min="0.01" max="1000000000" class="input" value="${escapeHtml(state.form.amount)}" placeholder="0.00" required />
        </div>

        <div class="field col-2">
          <label for="bankInput">Bank Origin</label>
          <input id="bankInput" type="text" maxlength="60" class="input" value="${escapeHtml(state.form.bank)}" placeholder="e.g., SBI, HDFC" />
        </div>

        <div class="field col-2">
          <label for="typeSelect">Classification</label>
          <select id="typeSelect" class="select">
            ${RECORD_TYPES.map((t) => `<option value="${escapeHtml(t)}" ${state.form.type === t ? 'selected' : ''}>${escapeHtml(t)}</option>`).join('')}
          </select>
        </div>

        <div class="field col-2">
          <label for="statusSelect">Status</label>
          <select id="statusSelect" class="select">
            ${RECORD_STATUSES.map((s) => `<option value="${escapeHtml(s)}" ${state.form.status === s ? 'selected' : ''}>${escapeHtml(s)}</option>`).join('')}
          </select>
        </div>

        <div class="field col-5">
          <label for="fundNameInput">Target Mutual Fund / SIP Label (Optional)</label>
          <input id="fundNameInput" type="text" maxlength="120" class="input" value="${escapeHtml(state.form.fundName)}" placeholder="e.g., Nifty 50 Index Direct Growth" />
        </div>

        <div class="field col-3">
          <label for="customDateInput">Month</label>
          <input id="customDateInput" type="month" class="input" value="${escapeHtml(state.form.customDate)}" required />
        </div>

        <div class="field col-4" style="justify-content:flex-end;">
          <div class="inline-row">
            <button type="submit" class="btn ${isEditing ? 'btn-primary' : 'btn-success'}" style="flex:1;" ${state.busyAction ? 'disabled' : ''}>
              ${isEditing ? 'Update Entry' : 'Log Entry'}
            </button>
            ${isEditing ? `<button type="button" class="btn btn-outline" id="btnCancelEdit">Cancel</button>` : ''}
          </div>
        </div>
      </form>
    </section>

    <section class="card">
      <div class="ledger-header">
        <div class="inline-row">
          <h2 class="card-title" style="margin:0;">Statement Listing — ${MONTH_NAMES[state.selectedMonth - 1]} ${state.selectedYear}</h2>
          <button type="button" class="btn btn-outline btn-sm" id="btnCopyPrevious" ${state.busyAction ? 'disabled' : ''}>📋 Copy Previous Month</button>
          <button type="button" class="btn btn-outline btn-sm" id="btnExportMonth" ${monthRecords.length === 0 ? 'disabled' : ''}>⬇ Export CSV</button>
        </div>

        <div class="balance-matrix">
          <span class="text-muted">BALANCE:</span>
          <span>Salary: ${formatINR(summary.salary)}</span>
          <span class="${summary.remaining >= 0 ? 'text-success' : 'text-danger'}">
            Remaining: ${formatINR(summary.remaining)}
          </span>
        </div>
      </div>

      ${monthRecords.length > 0 ? `
        <div class="filter-bar">
          <input id="searchInput" type="search" class="input input-sm" value="${escapeHtml(state.searchQuery)}" placeholder="Search item, bank, or fund..." />
          <select id="filterTypeSelect" class="select select-sm" aria-label="Filter by classification">
            <option value="ALL" ${state.filterType === 'ALL' ? 'selected' : ''}>All Types</option>
            ${RECORD_TYPES.map((t) => `<option value="${escapeHtml(t)}" ${state.filterType === t ? 'selected' : ''}>${escapeHtml(t)}</option>`).join('')}
          </select>
          <select id="filterStatusSelect" class="select select-sm" aria-label="Filter by status">
            <option value="ALL" ${state.filterStatus === 'ALL' ? 'selected' : ''}>All Statuses</option>
            ${RECORD_STATUSES.map((s) => `<option value="${escapeHtml(s)}" ${state.filterStatus === s ? 'selected' : ''}>${escapeHtml(s)}</option>`).join('')}
          </select>
          ${(state.searchQuery || state.filterType !== 'ALL' || state.filterStatus !== 'ALL')
            ? `<button type="button" class="btn btn-outline btn-sm" id="btnClearFilters">Clear</button>` : ''}
        </div>
      ` : ''}

      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Item Description</th>
              <th class="text-end">Amount</th>
              <th>Bank Origin</th>
              <th>Classification</th>
              <th>Status (click to cycle)</th>
              <th>Associated Fund</th>
              <th class="text-end">Actions</th>
            </tr>
          </thead>
          <tbody>
            ${state.loadingData ? `
              <tr><td colspan="7" class="empty-state">Loading your records...</td></tr>
            ` : filteredRecords.length === 0 ? `
              <tr>
                <td colspan="7" class="empty-state">
                  <p>${monthRecords.length === 0
                    ? `No entries logged for ${MONTH_NAMES[state.selectedMonth - 1]} ${state.selectedYear}.`
                    : 'No entries match your current filters.'}</p>
                  ${monthRecords.length === 0
                    ? `<button type="button" class="btn btn-outline-primary btn-sm" id="btnCopyPreviousEmpty">📋 Copy Entries from Previous Month</button>`
                    : ''}
                </td>
              </tr>
            ` : filteredRecords.map((rec) => {
              const statusMeta = getStatusBadgeMeta(rec.status);
              return `
                <tr class="${state.editingId === rec.id ? 'row-editing' : ''}">
                  <td><strong>${escapeHtml(rec.expenseName)}</strong></td>
                  <td class="text-end num">${formatINR(rec.amount)}</td>
                  <td>${escapeHtml(rec.bank || '—')}</td>
                  <td><span class="${getTypeBadgeClass(rec.type)}">${escapeHtml(rec.type)}</span></td>
                  <td>
                    <button type="button" class="${statusMeta.cls}" data-action="cycle-status" data-id="${escapeHtml(rec.id)}" title="Click to change status">
                      ${escapeHtml(statusMeta.label)}
                    </button>
                  </td>
                  <td class="text-muted">${escapeHtml(rec.fundName || '—')}</td>
                  <td class="text-end">
                    <div class="inline-row" style="justify-content:flex-end;">
                      <button type="button" class="btn btn-outline-primary btn-sm" data-action="edit" data-id="${escapeHtml(rec.id)}">Edit</button>
                      <button type="button" class="btn btn-outline-danger btn-sm" data-action="delete" data-id="${escapeHtml(rec.id)}">Remove</button>
                    </div>
                  </td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>
    </section>
  `;
}

function renderAnnualView() {
  const yearOptions = buildYearOptions(state.records, state.salaries, state.selectedYear);
  const yearRecords = state.records.filter((r) => r.budgetYear === state.selectedYear);
  const yearSalaries = state.salaries.filter((s) => s.budgetYear === state.selectedYear);
  const annual = computeAnnualSummary(yearRecords, yearSalaries);

  return `
    <div class="card section-gap">
      <div class="inline-row" style="justify-content:space-between;">
        <div class="inline-row">
          <label class="control-label" for="annualYearSelect">Select Target Annual Cycle:</label>
          <select id="annualYearSelect" class="select select-sm">
            ${yearOptions.map((y) => `<option value="${y}" ${y === state.selectedYear ? 'selected' : ''}>${y}</option>`).join('')}
          </select>
        </div>
        <button type="button" class="btn btn-outline btn-sm" id="btnExportAnnual" ${yearRecords.length === 0 ? 'disabled' : ''}>⬇ Export Annual CSV</button>
      </div>
    </div>

    <div class="card section-gap">
      <div class="ledger-header">
        <h2 class="card-title" style="margin:0; font-size:1.1rem; color:var(--text);">
          📈 Full-Year Financial Health &amp; Collated Analysis (${state.selectedYear})
        </h2>
        <span class="verdict-badge verdict-${annual.verdictTone}">
          ${escapeHtml(annual.healthVerdict)}
        </span>
      </div>

      <div class="card section-gap" style="background:var(--surface-muted); box-shadow:none;">
        <h3 class="card-title">Monthly Cashflow Overview (${state.selectedYear})</h3>
        <div class="bar-chart-box">
          <canvas id="annualBarChart"></canvas>
        </div>
      </div>

      <div class="grid-annual">
        <div class="card" style="background:var(--surface-muted); box-shadow:none;">
          <h3 class="card-title">Collated Yearly Spend per Item &amp; Classification</h3>
          <div class="table-wrap table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Item Description</th>
                  <th>Classification</th>
                  <th class="text-end">Yearly Total</th>
                  <th class="text-end">% of Outflows</th>
                </tr>
              </thead>
              <tbody>
                ${annual.collatedItems.length === 0 ? `
                  <tr><td colspan="4" class="empty-state">No logged records found for year ${state.selectedYear}.</td></tr>
                ` : annual.collatedItems.map((item) => {
                  const pct = annual.yearlyTotalOutflow > 0
                    ? `${((item.total / annual.yearlyTotalOutflow) * 100).toFixed(1)}%`
                    : '0.0%';
                  return `
                    <tr>
                      <td>
                        <strong>${escapeHtml(item.expenseName)}</strong>
                        <span class="text-muted" style="font-size:0.78rem;"> (${item.count})</span>
                      </td>
                      <td><span class="${getTypeBadgeClass(item.type)}">${escapeHtml(item.type)}</span></td>
                      <td class="text-end num">${formatINR(item.total)}</td>
                      <td class="text-end text-muted num">${pct}</td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>
          </div>
        </div>

        <div class="card" style="background:var(--surface-muted); box-shadow:none;">
          <h3 class="card-title">🎯 Financial Directions &amp; Advisory Panel</h3>
          <div class="runway-box">
            <div class="kpi-label" style="margin-bottom:6px;">Full-Year Runway Summary</div>
            <div class="runway-row">
              <span>Total Salary Baseline:</span>
              <strong>${formatINR(annual.yearlySalarySum)}</strong>
            </div>
            <div class="runway-row">
              <span>Total Living Expenses:</span>
              <strong class="text-danger">${formatINR(annual.yearlyExpensesSum)}</strong>
            </div>
            <div class="runway-row">
              <span>Total Wealth Investments:</span>
              <strong class="text-success">${formatINR(annual.yearlyInvestmentsSum)}</strong>
            </div>
            <div class="runway-row">
              <span>Total Loan Repayments/EMIs:</span>
              <strong class="text-warning">${formatINR(annual.yearlyLoanSum)}</strong>
            </div>
            <div class="runway-row runway-total">
              <span>Net Annual Surplus / Reserve:</span>
              <span class="${annual.yearlyNetRunway >= 0 ? 'text-success' : 'text-danger'}">${formatINR(annual.yearlyNetRunway)}</span>
            </div>
          </div>

          <div class="suggestion-list">
            ${annual.suggestions.map((s) => `
              <div class="suggestion-item suggestion-${s.tone}">
                <strong>${escapeHtml(s.title)}</strong>
                <span class="text-muted">${escapeHtml(s.detail)}</span>
              </div>
            `).join('')}
          </div>
        </div>
      </div>
    </div>
  `;
}

function renderModal() {
  if (!state.confirmModal) return '';
  return `
    <div class="modal-backdrop" id="confirmModalBackdrop" role="dialog" aria-modal="true" aria-labelledby="confirmModalTitle">
      <div class="modal-card">
        <h3 id="confirmModalTitle">${escapeHtml(state.confirmModal.title)}</h3>
        <p>${escapeHtml(state.confirmModal.message)}</p>
        <div class="modal-actions">
          <button type="button" class="btn btn-outline" id="btnModalCancel">Cancel</button>
          <button type="button" class="btn ${escapeHtml(state.confirmModal.confirmClass || 'btn-danger')}" id="btnModalConfirm">
            ${escapeHtml(state.confirmModal.confirmLabel || 'Confirm')}
          </button>
        </div>
      </div>
    </div>
  `;
}

function bindEvents() {
  document.getElementById('btnSignIn')?.addEventListener('click', () => {
    ensureSignedIn();
  });

  document.getElementById('btnSignOut')?.addEventListener('click', async () => {
    await signOutUser();
    showToast('Signed out.', 'info');
  });

  document.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeTab = btn.dataset.tab;
      render();
    });
  });

  document.getElementById('selectYear')?.addEventListener('change', (e) => {
    state.selectedYear = Number(e.target.value);
    if (!state.editingId) {
      state.form.customDate = `${state.selectedYear}-${padMonth(state.selectedMonth)}`;
    }
    render();
  });

  document.getElementById('selectMonth')?.addEventListener('change', (e) => {
    state.selectedMonth = Number(e.target.value);
    if (!state.editingId) {
      state.form.customDate = `${state.selectedYear}-${padMonth(state.selectedMonth)}`;
    }
    render();
  });

  document.getElementById('btnPrevMonth')?.addEventListener('click', () => {
    const prev = getPreviousYearMonth(state.selectedYear, state.selectedMonth);
    state.selectedYear = prev.year;
    state.selectedMonth = prev.month;
    if (!state.editingId) {
      state.form.customDate = `${prev.year}-${padMonth(prev.month)}`;
    }
    render();
  });

  document.getElementById('btnNextMonth')?.addEventListener('click', () => {
    const next = getNextYearMonth(state.selectedYear, state.selectedMonth);
    state.selectedYear = next.year;
    state.selectedMonth = next.month;
    if (!state.editingId) {
      state.form.customDate = `${next.year}-${padMonth(next.month)}`;
    }
    render();
  });

  document.getElementById('annualYearSelect')?.addEventListener('change', (e) => {
    state.selectedYear = Number(e.target.value);
    render();
  });

  document.getElementById('salaryForm')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const val = document.getElementById('salaryInput').value;
    handleSaveSalary(val);
  });

  const syncForm = () => {
    const en = document.getElementById('expenseNameInput');
    if (!en) return;
    state.form.expenseName = en.value;
    state.form.amount = document.getElementById('amountInput').value;
    state.form.bank = document.getElementById('bankInput').value;
    state.form.type = document.getElementById('typeSelect').value;
    state.form.status = document.getElementById('statusSelect').value;
    state.form.fundName = document.getElementById('fundNameInput').value;
    state.form.customDate = document.getElementById('customDateInput').value;
  };

  document.getElementById('entryForm')?.addEventListener('input', syncForm);
  document.getElementById('entryForm')?.addEventListener('change', syncForm);
  document.getElementById('entryForm')?.addEventListener('submit', (e) => {
    e.preventDefault();
    syncForm();
    handleSaveRecord(state.form);
  });

  document.getElementById('btnCancelEdit')?.addEventListener('click', () => {
    state.editingId = null;
    state.form = createEmptyForm(state.selectedYear, state.selectedMonth);
    render();
  });

  document.getElementById('btnCopyPrevious')?.addEventListener('click', promptCopyPreviousMonth);
  document.getElementById('btnCopyPreviousEmpty')?.addEventListener('click', promptCopyPreviousMonth);
  document.getElementById('btnExportMonth')?.addEventListener('click', exportMonthlyCsv);
  document.getElementById('btnExportAnnual')?.addEventListener('click', exportAnnualCsv);

  document.getElementById('searchInput')?.addEventListener('input', (e) => {
    state.searchQuery = e.target.value;
    const pos = e.target.selectionStart;
    render();
    const nextInput = document.getElementById('searchInput');
    if (nextInput) {
      nextInput.focus();
      try { nextInput.setSelectionRange(pos, pos); } catch {}
    }
  });

  document.getElementById('filterTypeSelect')?.addEventListener('change', (e) => {
    state.filterType = e.target.value;
    render();
  });

  document.getElementById('filterStatusSelect')?.addEventListener('change', (e) => {
    state.filterStatus = e.target.value;
    render();
  });

  document.getElementById('btnClearFilters')?.addEventListener('click', () => {
    state.searchQuery = '';
    state.filterType = 'ALL';
    state.filterStatus = 'ALL';
    render();
  });

  document.querySelectorAll('[data-action="cycle-status"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const rec = state.records.find((r) => r.id === btn.dataset.id);
      if (rec) handleCycleStatus(rec);
    });
  });

  document.querySelectorAll('[data-action="edit"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const rec = state.records.find((r) => r.id === btn.dataset.id);
      if (!rec) return;
      state.editingId = rec.id;
      state.selectedYear = rec.budgetYear;
      state.selectedMonth = rec.budgetMonth;
      state.form = {
        expenseName: rec.expenseName || '',
        amount: rec.amount ?? '',
        bank: rec.bank || '',
        type: rec.type || 'Expense',
        status: rec.status || 'Pending',
        fundName: rec.fundName || '',
        customDate: `${rec.budgetYear}-${padMonth(rec.budgetMonth)}`
      };
      render();
      document.getElementById('entryForm')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  });

  document.querySelectorAll('[data-action="delete"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const rec = state.records.find((r) => r.id === btn.dataset.id);
      if (!rec) return;
      state.confirmModal = {
        title: 'Remove Entry',
        message: `Are you sure you want to remove "${rec.expenseName}" (${formatINR(rec.amount)})? This action cannot be undone.`,
        confirmLabel: 'Remove',
        confirmClass: 'btn-danger',
        onConfirm: () => handleDeleteConfirmed(rec)
      };
      render();
    });
  });

  document.getElementById('btnModalCancel')?.addEventListener('click', () => {
    state.confirmModal = null;
    render();
  });

  document.getElementById('confirmModalBackdrop')?.addEventListener('click', (e) => {
    if (e.target.id === 'confirmModalBackdrop') {
      state.confirmModal = null;
      render();
    }
  });

  document.getElementById('btnModalConfirm')?.addEventListener('click', () => {
    const fn = state.confirmModal?.onConfirm;
    if (typeof fn === 'function') fn();
  });
}

function render() {
  destroyCharts();
  const root = document.getElementById('app');
  root.innerHTML = `
    <div class="app-shell">
      ${renderHeader()}
      ${renderBanners()}
      ${state.activeTab === 'monthly' ? renderMonthlyView() : renderAnnualView()}
    </div>
    ${renderModal()}
  `;

  bindEvents();
  renderToast();

  if (state.activeTab === 'monthly') {
    const monthRecords = getMonthRecords(state.selectedYear, state.selectedMonth);
    const salaryAmount = getMonthSalary(state.selectedYear, state.selectedMonth);
    renderMonthlyChart(computeMonthlySummary(monthRecords, salaryAmount));
  } else {
    const yearRecords = state.records.filter((r) => r.budgetYear === state.selectedYear);
    const yearSalaries = state.salaries.filter((s) => s.budgetYear === state.selectedYear);
    renderAnnualChart(computeAnnualSummary(yearRecords, yearSalaries));
  }
}

render();
