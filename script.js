const STORAGE_KEY = "money-tracker.transactions.v1";
const VALID_TRANSACTION_TYPES = new Set(["income", "expense", "Solar", "Hotel", "Makan", "Toll"]);
const AUTH_USERNAME = "admin";
const AUTH_PASSWORD = "121215";
const AUTH_SESSION_KEY = "money-tracker.authenticated";
const currencyFormatter = new Intl.NumberFormat("id-ID", {
  style: "currency",
  currency: "IDR",
  maximumFractionDigits: 0,
});

const transactionForm = document.querySelector("#transaction-form");
const topupForm = document.querySelector("#topup-form");
const transactionList = document.querySelector("#transaction-list");
const filterSelect = document.querySelector("#transaction-filter");
const emptyState = document.querySelector("#empty-state");
const exportButton = document.querySelector("#export-button");
const loginForm = document.querySelector("#login-form");
const loginError = document.querySelector("#login-error");
let transactions = loadTransactions();

try {
  document.body.classList.toggle("is-authenticated", sessionStorage.getItem(AUTH_SESSION_KEY) === "true");
} catch {
  document.body.classList.remove("is-authenticated");
}

loginForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const formData = new FormData(loginForm);
  const username = String(formData.get("username")).trim();
  const password = String(formData.get("password"));

  if (username !== AUTH_USERNAME || password !== AUTH_PASSWORD) {
    loginError.textContent = "Username or password is incorrect.";
    return;
  }

  try {
    sessionStorage.setItem(AUTH_SESSION_KEY, "true");
  } catch {
    // Keep the dashboard available for this page view if session storage is disabled.
  }
  document.body.classList.add("is-authenticated");
  loginError.textContent = "";
  loginForm.reset();
});

document.querySelector("#logout-button").addEventListener("click", () => {
  try {
    sessionStorage.removeItem(AUTH_SESSION_KEY);
  } catch {
    // The page still locks for this view if session storage is disabled.
  }
  document.body.classList.remove("is-authenticated");
  loginError.textContent = "";
  document.querySelector("#login-username").focus();
});

// Read saved records defensively so malformed browser data cannot break the dashboard.
function loadTransactions() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
    if (!Array.isArray(saved)) return [];

    return saved.filter((item) =>
      item &&
      typeof item.id === "string" &&
      VALID_TRANSACTION_TYPES.has(item.type) &&
      typeof item.description === "string" &&
      Number.isFinite(item.amount) &&
      item.amount > 0 &&
      typeof item.date === "string"
    );
  } catch {
    return [];
  }
}

// Save the full ledger after each change and report storage failures without losing the current view.
function saveTransactions(messageElement) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(transactions));
    return true;
  } catch {
    showMessage(messageElement, "Could not save changes in this browser.", true);
    return false;
  }
}

function formatCurrency(amount) {
  return currencyFormatter.format(amount).replace("IDR", "Rp");
}

function isIncomeType(type) {
  return type === "income";
}

function getLocalDateString(date = new Date()) {
  const localDate = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return localDate.toISOString().slice(0, 10);
}

function formatDate(dateString) {
  const date = new Date(`${dateString}T00:00:00`);
  return new Intl.DateTimeFormat("en-ID", { day: "numeric", month: "short", year: "numeric" }).format(date);
}

function showMessage(element, message, isError = false) {
  element.textContent = message;
  element.classList.toggle("is-error", isError);
}

function createTransaction(type, description, amount, date) {
  return {
    id: globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`,
    type,
    description: description.trim(),
    amount,
    date,
    createdAt: Date.now(),
  };
}

// Calculate the running balance in date order, then show the latest activity first.
function getTransactionsWithBalances() {
  const chronological = [...transactions].sort((a, b) =>
    a.date.localeCompare(b.date) || (a.createdAt || 0) - (b.createdAt || 0) || a.id.localeCompare(b.id)
  );
  let runningBalance = 0;
  const withBalances = chronological.map((transaction) => {
    runningBalance += isIncomeType(transaction.type) ? transaction.amount : -transaction.amount;
    return { ...transaction, runningBalance };
  });
  return withBalances.reverse();
}

// Refresh all summary values, the monthly report, and the filtered history table.
function renderDashboard() {
  const income = transactions.reduce((sum, item) => sum + (isIncomeType(item.type) ? item.amount : 0), 0);
  const expenses = transactions.reduce((sum, item) => sum + (!isIncomeType(item.type) ? item.amount : 0), 0);
  document.querySelector("#current-balance").textContent = formatCurrency(income - expenses);
  document.querySelector("#total-income").textContent = formatCurrency(income);
  document.querySelector("#total-expenses").textContent = formatCurrency(expenses);
  renderMonthlySummary();
  renderHistory();
}

function renderMonthlySummary() {
  const now = new Date();
  const monthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const monthTransactions = transactions.filter((item) => item.date.startsWith(monthKey));
  const income = monthTransactions.reduce((sum, item) => sum + (isIncomeType(item.type) ? item.amount : 0), 0);
  const expenses = monthTransactions.reduce((sum, item) => sum + (!isIncomeType(item.type) ? item.amount : 0), 0);
  const maximum = Math.max(income, expenses, 1);

  document.querySelector("#report-month").textContent = new Intl.DateTimeFormat("en-ID", { month: "long", year: "numeric" }).format(now);
  document.querySelector("#monthly-income").textContent = formatCurrency(income);
  document.querySelector("#monthly-expenses").textContent = formatCurrency(expenses);
  const savingsElement = document.querySelector("#monthly-savings");
  savingsElement.textContent = formatCurrency(income - expenses);
  savingsElement.classList.toggle("is-negative", income < expenses);
  document.querySelector("#income-bar").style.width = `${(income / maximum) * 100}%`;
  document.querySelector("#expense-bar").style.width = `${(expenses / maximum) * 100}%`;
}

function renderHistory() {
  const selectedType = filterSelect.value;
  const allRows = getTransactionsWithBalances();
  const visibleRows = selectedType === "all" ? allRows : allRows.filter((item) =>
    selectedType === "income" ? isIncomeType(item.type) : !isIncomeType(item.type)
  );
  transactionList.replaceChildren();
  document.querySelector("#transaction-count").textContent = String(transactions.length);
  emptyState.hidden = visibleRows.length > 0;
  exportButton.disabled = transactions.length === 0;

  for (const transaction of visibleRows) {
    const row = document.createElement("tr");
    const dateCell = document.createElement("td");
    dateCell.className = "date-cell";
    dateCell.textContent = formatDate(transaction.date);

    const descriptionCell = document.createElement("td");
    descriptionCell.className = "description-cell";
    descriptionCell.textContent = transaction.description;

    const typeCell = document.createElement("td");
    const badge = document.createElement("span");
    badge.className = `type-badge type-${transaction.type}`;
    badge.textContent = transaction.type === "income" ? "Income" : transaction.type === "expense" ? "Expense" : transaction.type;
    typeCell.append(badge);

    const amountCell = document.createElement("td");
    amountCell.className = `align-right amount-${isIncomeType(transaction.type) ? "income" : "expense"}`;
    amountCell.textContent = `${isIncomeType(transaction.type) ? "+" : "−"}${formatCurrency(transaction.amount)}`;

    const balanceCell = document.createElement("td");
    balanceCell.className = "align-right running-balance";
    balanceCell.textContent = formatCurrency(transaction.runningBalance);

    const actionCell = document.createElement("td");
    const deleteButton = document.createElement("button");
    deleteButton.className = "delete-button";
    deleteButton.type = "button";
    deleteButton.textContent = "×";
    deleteButton.setAttribute("aria-label", `Delete ${transaction.description}`);
    deleteButton.addEventListener("click", () => deleteTransaction(transaction.id));
    actionCell.append(deleteButton);

    row.append(dateCell, descriptionCell, typeCell, amountCell, balanceCell, actionCell);
    transactionList.append(row);
  }
}

function deleteTransaction(id) {
  const transaction = transactions.find((item) => item.id === id);
  if (!transaction || !window.confirm(`Delete “${transaction.description}” from your history?`)) return;
  transactions = transactions.filter((item) => item.id !== id);
  if (saveTransactions(document.querySelector("#transaction-message"))) renderDashboard();
}

// Turn every ledger entry into a correctly escaped CSV cell for spreadsheet imports.
function toCsvCell(value) {
  return `"${String(value).replaceAll('"', '""')}"`;
}

function exportCsv() {
  if (transactions.length === 0) return;
  const rows = getTransactionsWithBalances();
  const csvRows = [
    ["Date", "Description", "Type", "Amount (IDR)", "Running Balance (IDR)"],
    ...rows.map((item) => [item.date, item.description, item.type, isIncomeType(item.type) ? item.amount : -item.amount, item.runningBalance]),
  ];
  const csv = `\uFEFF${csvRows.map((row) => row.map(toCsvCell).join(",")).join("\r\n")}`;
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `money-tracker-${getLocalDateString()}.csv`;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

transactionForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const formData = new FormData(transactionForm);
  const amount = Number(formData.get("amount"));
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    showMessage(document.querySelector("#transaction-message"), "Enter a whole amount greater than zero.", true);
    return;
  }

  transactions.push(createTransaction(formData.get("type"), formData.get("description"), amount, formData.get("date")));
  const saved = saveTransactions(document.querySelector("#transaction-message"));
  renderDashboard();
  if (saved) showMessage(document.querySelector("#transaction-message"), "Transaction added.");
  transactionForm.reset();
  document.querySelector("#transaction-date").value = getLocalDateString();
});

topupForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const amount = Number(new FormData(topupForm).get("amount"));
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    showMessage(document.querySelector("#topup-message"), "Enter a whole amount greater than zero.", true);
    return;
  }

  transactions.push(createTransaction("income", "Top up", amount, getLocalDateString()));
  const saved = saveTransactions(document.querySelector("#topup-message"));
  renderDashboard();
  if (saved) showMessage(document.querySelector("#topup-message"), `${formatCurrency(amount)} added to your balance.`);
  topupForm.reset();
});

document.querySelectorAll(".quick-amount").forEach((button) => {
  button.addEventListener("click", () => {
    document.querySelector("#topup-amount").value = button.dataset.amount;
    document.querySelector("#topup-amount").focus();
  });
});

filterSelect.addEventListener("change", renderHistory);
exportButton.addEventListener("click", exportCsv);
document.querySelector("#today-label").textContent = new Intl.DateTimeFormat("en-ID", { weekday: "short", day: "numeric", month: "short", year: "numeric" }).format(new Date());
document.querySelector("#transaction-date").value = getLocalDateString();
renderDashboard();