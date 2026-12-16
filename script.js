const STORAGE_KEY = "money-tracker.transactions.v1";
const VALID_TRANSACTION_TYPES = new Set(["income", "expense", "Solar", "Hotel", "Makan", "Toll"]);
const DEFAULT_FUEL_PRICE = 6800;
const DEFAULT_DASHBOARD_TITLE = "My Dec 2026 Trips";
const DEFAULT_DASHBOARD_SUBTITLE = "A clear picture of what comes in and what goes out.";
const ALLOCATION_TYPES = [
  { type: "income", label: "Income" },
  { type: "expense", label: "Expense" },
  { type: "Solar", label: "Solar" },
  { type: "Hotel", label: "Hotel" },
  { type: "Makan", label: "Makan" },
  { type: "Toll", label: "Toll" },
];
const supabaseConfig = window.MONEY_TRACKER_SUPABASE_CONFIG;
const supabaseClient = window.supabase?.createClient &&
  supabaseConfig?.url &&
  supabaseConfig.anonKey &&
  !supabaseConfig.anonKey.includes("PASTE_")
  ? window.supabase.createClient(supabaseConfig.url, supabaseConfig.anonKey)
  : null;
const currencyFormatter = new Intl.NumberFormat("id-ID", {
  style: "currency",
  currency: "IDR",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const transactionForm = document.querySelector("#transaction-form");
const transactionTypeSelect = document.querySelector("#transaction-type");
const solarTripFields = document.querySelector("#solar-trip-fields");
const solarKmCurrentInput = document.querySelector("#solar-km-current");
const solarPriceDisplay = document.querySelector("#solar-price-display");
const transactionHeading = document.querySelector("#transaction-heading");
const transactionSubmit = document.querySelector("#transaction-submit");
const cancelEditButton = document.querySelector("#cancel-edit");
const topupForm = document.querySelector("#topup-form");
const transactionList = document.querySelector("#transaction-list");
const filterSelect = document.querySelector("#transaction-filter");
const emptyState = document.querySelector("#empty-state");
const exportButton = document.querySelector("#export-button");
const loginForm = document.querySelector("#login-form");
const loginError = document.querySelector("#login-error");
const loginButton = loginForm.querySelector('button[type="submit"]');
const transactionMessage = document.querySelector("#transaction-message");
const receiptInput = document.querySelector("#receipt-image");
const receiptFileName = document.querySelector("#receipt-file-name");
const receiptStatus = document.querySelector("#receipt-status");
const scanReceiptButton = document.querySelector("#scan-receipt");
let transactions = [];
let vehicleTrips = [];
let currentFuelPrice = DEFAULT_FUEL_PRICE;
let currentDashboardTitle = DEFAULT_DASHBOARD_TITLE;
let currentDashboardSubtitle = DEFAULT_DASHBOARD_SUBTITLE;
let editingTransactionId = null;
let currentUser = null;
let loadedUserId = null;

loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!supabaseClient) {
    loginError.textContent = "Add the Supabase public key to supabase-config.js first.";
    return;
  }

  const formData = new FormData(loginForm);
  const email = String(formData.get("email")).trim();
  const password = String(formData.get("password"));
  loginButton.disabled = true;
  loginButton.textContent = "Signing in...";
  try {
    const { data, error } = await supabaseClient.auth.signInWithPassword({ email, password });
    if (error) {
      loginError.textContent = getAuthErrorMessage(error);
      return;
    }

    loginError.textContent = "";
    await applyAuthSession(data.session);
  } catch {
    loginError.textContent = "Could not reach Supabase. Check your internet connection and try again.";
  } finally {
    loginButton.disabled = false;
    loginButton.innerHTML = 'Sign in <span aria-hidden="true">→</span>';
  }
});

function getAuthErrorMessage(error) {
  const message = String(error.message || "");
  if (/email not confirmed/i.test(message)) {
    return "Email belum dikonfirmasi. Minta pemilik proyek mengonfirmasinya di Authentication → Users.";
  }
  if (/invalid login credentials/i.test(message)) {
    return "Email/password tidak cocok, atau akun belum dibuat di Authentication → Users.";
  }
  if (/network|fetch/i.test(message)) {
    return "Tidak dapat menghubungi Supabase. Periksa koneksi internet dan Project URL.";
  }
  return `Login gagal${error.status ? ` (${error.status})` : ""}: ${message || "periksa konfigurasi dan akun Supabase."}`;
}

function getTransactionSaveErrorMessage(error) {
  const message = String(error.message || "");
  if (/schema cache|could not find the .*column|could not find the table/i.test(message)) {
    return "Skema Supabase belum diperbarui. Jalankan ulang supabase/schema.sql di SQL Editor, lalu reload schema.";
  }
  if (error.code === "42501") {
    return "Supabase menolak akses. Periksa RLS policy untuk transaksi dan pengguna yang sedang login.";
  }
  if (error.code === "23514") {
    return `Data ditolak constraint database: ${message}. Jalankan ulang supabase/schema.sql terbaru agar KM Saat Ini boleh menjadi baseline.`;
  }
  return `Transaksi gagal disimpan${error.code ? ` (${error.code})` : ""}: ${message || "periksa skema dan akses Supabase."}`;
}

document.querySelector("#logout-button").addEventListener("click", async () => {
  if (!supabaseClient) return;
  const { error } = await supabaseClient.auth.signOut();
  if (error) {
    showMessage(transactionMessage, "Could not sign out. Please try again.", true);
  }
});

async function applyAuthSession(session) {
  if (!session?.user) {
    currentUser = null;
    loadedUserId = null;
    transactions = [];
    vehicleTrips = [];
    currentFuelPrice = DEFAULT_FUEL_PRICE;
    currentDashboardTitle = DEFAULT_DASHBOARD_TITLE;
    currentDashboardSubtitle = DEFAULT_DASHBOARD_SUBTITLE;
    document.body.classList.remove("is-authenticated");
    applyDashboardCopy();
    solarPriceDisplay.textContent = `${formatCurrency(DEFAULT_FUEL_PRICE)} / L`;
    document.querySelector("#fuel-price-setting").value = formatIdInput(DEFAULT_FUEL_PRICE);
    document.querySelector("#dashboard-title-setting").value = DEFAULT_DASHBOARD_TITLE;
    document.querySelector("#dashboard-subtitle-setting").value = DEFAULT_DASHBOARD_SUBTITLE;
    loginForm.reset();
    renderDashboard();
    renderVehicleDashboard();
    return;
  }

  currentUser = session.user;
  const displayName = currentUser.user_metadata?.full_name || currentUser.email?.split("@")[0] || "Admin";
  document.querySelector("#profile-label").textContent = displayName;
  document.querySelector("#profile-avatar").textContent = displayName.charAt(0).toUpperCase();
  document.body.classList.add("is-authenticated");

  if (loadedUserId !== currentUser.id) {
    loadedUserId = currentUser.id;
    currentFuelPrice = DEFAULT_FUEL_PRICE;
    document.querySelector("#fuel-price-setting").value = formatIdInput(DEFAULT_FUEL_PRICE);
    solarPriceDisplay.textContent = `${formatCurrency(DEFAULT_FUEL_PRICE)} / L`;
    updateSolarTripFields();
    await loadSharedTransactions();
    await Promise.all([loadSharedVehicleTrips(), loadFuelSettings()]);
  }
}

function initializeSupabaseAuth() {
  if (!supabaseClient) {
    loginError.textContent = "Add the Supabase public key to supabase-config.js first.";
    return;
  }

  supabaseClient.auth.onAuthStateChange((_event, session) => {
    queueMicrotask(() => void applyAuthSession(session));
  });
  supabaseClient.auth.getSession().then(({ data, error }) => {
    if (error) {
      loginError.textContent = "Could not check your Supabase session. Reload the page to try again.";
      return;
    }
    void applyAuthSession(data.session);
  });
}

// Read the old browser ledger only for a one-time migration into an empty shared database.
function getLegacyTransactions() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
    if (!Array.isArray(saved)) return [];

    return saved.filter((item) =>
      item &&
      typeof item.id === "string" &&
      VALID_TRANSACTION_TYPES.has(item.type) &&
      typeof item.description === "string" &&
      parseAmount(item.amount) !== null &&
      typeof item.date === "string"
    );
  } catch {
    return [];
  }
}

async function loadSharedTransactions() {
  showMessage(transactionMessage, "Loading shared transactions...");
  const { data, error } = await supabaseClient
    .from("transactions")
    .select("id, created_by, description, type, amount, transaction_date, km_awal, km_akhir, harga_per_liter_solar, created_at")
    .order("transaction_date", { ascending: false })
    .order("created_at", { ascending: false });

  if (error) {
    showMessage(transactionMessage, "Could not load shared data. Check the Supabase schema and access policies.", true);
    return;
  }

  let rows = data;
  if (rows.length === 0) {
    const legacyTransactions = getLegacyTransactions();
    if (legacyTransactions.length > 0 && window.confirm(`Import ${legacyTransactions.length} transactions from this browser into the shared Supabase ledger?`)) {
      const importedRows = legacyTransactions.map((item) => ({
        created_by: currentUser.id,
        description: item.description,
        type: item.type,
        amount: parseAmount(item.amount),
        transaction_date: item.date,
        solar_trip_required: item.type !== "Solar",
      }));
      const { data: imported, error: importError } = await supabaseClient
        .from("transactions")
        .insert(importedRows)
        .select("id, created_by, description, type, amount, transaction_date, km_awal, km_akhir, harga_per_liter_solar, created_at");

      if (importError) {
        showMessage(transactionMessage, "Could not import browser transactions. Check your Supabase permissions.", true);
        return;
      }
      localStorage.removeItem(STORAGE_KEY);
      rows = imported || [];
    }
  }

  transactions = rows.map((item) => ({
    id: item.id,
    createdBy: item.created_by,
    description: item.description,
    type: item.type,
    amount: Number(item.amount),
    date: item.transaction_date,
    kmAwal: item.km_awal == null ? null : Number(item.km_awal),
    kmAkhir: item.km_akhir == null ? null : Number(item.km_akhir),
    hargaPerLiterSolar: item.harga_per_liter_solar == null ? null : Number(item.harga_per_liter_solar),
    createdAt: Date.parse(item.created_at),
  }));
  renderDashboard();
  showMessage(transactionMessage, "Shared data is up to date.");
}

async function loadSharedVehicleTrips() {
  const { data, error } = await supabaseClient
    .from("vehicle_trips")
    .select("id, transaction_id, created_by, tanggal, km_awal, km_akhir, jarak_tempuh, amount_solar, harga_per_liter, total_liter, km_per_liter, created_at")
    .order("tanggal", { ascending: false })
    .order("created_at", { ascending: false });

  if (error) {
    showMessage(document.querySelector("#journey-message"), "Could not load journeys. Run the vehicle schema and check its policies.", true);
    return;
  }

  vehicleTrips = data.map((trip) => ({
    id: trip.id,
    transactionId: trip.transaction_id,
    createdBy: trip.created_by,
    tanggal: trip.tanggal,
    kmAwal: Number(trip.km_awal),
    kmAkhir: Number(trip.km_akhir),
    jarakTempuh: Number(trip.jarak_tempuh),
    amountSolar: Number(trip.amount_solar),
    hargaPerLiter: Number(trip.harga_per_liter),
    totalLiter: Number(trip.total_liter),
    kmPerLiter: Number(trip.km_per_liter),
    createdAt: trip.created_at,
  }));
  renderVehicleDashboard();
}

async function loadFuelSettings() {
  const { data, error } = await supabaseClient
    .from("vehicle_settings")
    .select("harga_per_liter, dashboard_title, dashboard_subtitle")
    .eq("id", "default")
    .maybeSingle();

  if (error) {
    showMessage(document.querySelector("#fuel-setting-message"), "Could not load shared settings. Run the vehicle schema.", true);
    return;
  }

  currentFuelPrice = data ? Number(data.harga_per_liter) : DEFAULT_FUEL_PRICE;
  currentDashboardTitle = data?.dashboard_title?.trim() || DEFAULT_DASHBOARD_TITLE;
  currentDashboardSubtitle = data?.dashboard_subtitle?.trim() || DEFAULT_DASHBOARD_SUBTITLE;
  document.querySelector("#fuel-price-setting").value = formatIdInput(currentFuelPrice);
  document.querySelector("#dashboard-title-setting").value = currentDashboardTitle;
  document.querySelector("#dashboard-subtitle-setting").value = currentDashboardSubtitle;
  applyDashboardCopy();
  solarPriceDisplay.textContent = `${formatCurrency(currentFuelPrice)} / L`;
  updateJourneyPreview();
}

function applyDashboardCopy() {
  document.querySelector("#page-title").textContent = currentDashboardTitle;
  document.querySelector("#page-subtitle").textContent = currentDashboardSubtitle;
}

function formatCurrency(amount) {
  return currencyFormatter.format(amount).replace("IDR", "Rp");
}

function parseAmount(value) {
  const amount = Number(String(value).replace(/,/g, "").trim());
  if (!Number.isFinite(amount) || amount <= 0) return null;

  const cents = Math.round(amount * 100);
  if (!Number.isSafeInteger(cents) || Math.abs(amount - cents / 100) > 1e-9) return null;
  return cents / 100;
}

function parseIdNumber(value) {
  const normalized = String(value).replace(/\./g, "").replace(",", ".").trim();
  if (!normalized) return null;
  const amount = Number(normalized);
  if (!Number.isFinite(amount) || amount < 0) return null;
  const cents = Math.round(amount * 100);
  if (!Number.isSafeInteger(cents) || Math.abs(amount - cents / 100) > 1e-9) return null;
  return cents / 100;
}

function formatIdInput(value) {
  const normalized = String(value).replace(/\./g, "").replace(/[^\d,]/g, "");
  if (!normalized) return "";
  const [whole, ...fractionParts] = normalized.split(",");
  const groupedWhole = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  const fraction = fractionParts.join("").slice(0, 2);
  return fractionParts.length ? `${groupedWhole},${fraction}` : groupedWhole;
}

function formatIdNumber(value, maximumFractionDigits = 2) {
  return new Intl.NumberFormat("id-ID", { maximumFractionDigits }).format(value);
}

function calculateJourney(kmAwal, kmAkhir, amountSolar, hargaPerLiter) {
  if (!(kmAkhir >= kmAwal) || !(amountSolar > 0) || !(hargaPerLiter > 0)) return null;
  const jarakTempuh = kmAkhir - kmAwal;
  const totalLiter = amountSolar / hargaPerLiter;
  return { jarakTempuh, totalLiter, kmPerLiter: jarakTempuh / totalLiter };
}

function getPreviousSolarOdometer(excludingTransactionId = null) {
  const previousTrips = vehicleTrips.filter((trip) => trip.transactionId !== excludingTransactionId);
  if (previousTrips.length === 0) return null;
  return Math.max(...previousTrips.map((trip) => trip.kmAkhir));
}

function updateJourneyPreview() {
  const kmAkhir = parseIdNumber(solarKmCurrentInput.value);
  const amountSolar = parseAmount(document.querySelector("#amount").value);
  const transaction = transactions.find((item) => item.id === editingTransactionId);
  const previousOdometer = getPreviousSolarOdometer(editingTransactionId);
  const kmAwal = previousOdometer ?? kmAkhir;
  const fuelPrice = transaction?.type === "Solar" && transaction.hargaPerLiterSolar > 0
    ? transaction.hargaPerLiterSolar
    : currentFuelPrice;
  const result = kmAwal !== null && kmAkhir !== null && amountSolar !== null && kmAkhir >= kmAwal
    ? calculateJourney(kmAwal, kmAkhir, amountSolar, fuelPrice)
    : null;

  document.querySelector("#journey-preview-distance").textContent = `${formatIdNumber(result?.jarakTempuh || 0)} km`;
  document.querySelector("#journey-preview-liters").textContent = `${formatIdNumber(result?.totalLiter || 0)} L`;
  document.querySelector("#journey-preview-efficiency").textContent = `${formatIdNumber(result?.kmPerLiter || 0)} km/L`;
}

function updateSolarTripFields() {
  const isSolar = transactionTypeSelect.value === "Solar";
  solarTripFields.hidden = !isSolar;
  solarKmCurrentInput.required = isSolar;

  const transaction = transactions.find((item) => item.id === editingTransactionId);
  const fuelPrice = transaction?.type === "Solar" && transaction.hargaPerLiterSolar > 0
    ? transaction.hargaPerLiterSolar
    : currentFuelPrice;
  solarPriceDisplay.textContent = `${formatCurrency(fuelPrice)} / L`;
  updateJourneyPreview();
}

function applyIdNumberMask(input) {
  const cursor = input.selectionStart ?? input.value.length;
  const beforeCursor = input.value.slice(0, cursor);
  const digitsBeforeCursor = (beforeCursor.match(/\d/g) || []).length;
  const decimalBeforeCursor = beforeCursor.includes(",");
  const formatted = formatIdInput(input.value);
  input.value = formatted;

  let nextCursor = 0;
  let countedDigits = 0;
  while (nextCursor < formatted.length && countedDigits < digitsBeforeCursor) {
    if (/\d/.test(formatted[nextCursor])) countedDigits += 1;
    nextCursor += 1;
  }
  const decimalIndex = formatted.indexOf(",");
  if (decimalBeforeCursor && decimalIndex >= 0) nextCursor = Math.max(nextCursor, decimalIndex + 1);
  input.setSelectionRange(nextCursor, nextCursor);
  updateJourneyPreview();
}

document.querySelectorAll(".id-number-mask").forEach((input) => {
  input.addEventListener("input", () => applyIdNumberMask(input));
});
document.querySelector("#amount").addEventListener("input", updateJourneyPreview);
transactionTypeSelect.addEventListener("change", updateSolarTripFields);

function formatAmountInputValue(value) {
  const normalized = String(value).replace(/,/g, "").replace(/[^\d.]/g, "");
  if (!normalized) return "";

  const decimalIndex = normalized.indexOf(".");
  const integerPart = decimalIndex < 0 ? normalized : normalized.slice(0, decimalIndex);
  const fractionPart = decimalIndex < 0 ? "" : normalized.slice(decimalIndex + 1).replace(/\./g, "").slice(0, 2);
  const groupedInteger = (integerPart || "0").replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return decimalIndex < 0 ? groupedInteger : `${groupedInteger}.${fractionPart}`;
}

function applyAmountMask(input) {
  const cursor = input.selectionStart ?? input.value.length;
  const textBeforeCursor = input.value.slice(0, cursor);
  const digitsBeforeCursor = (textBeforeCursor.match(/\d/g) || []).length;
  const decimalBeforeCursor = textBeforeCursor.includes(".");
  const formatted = formatAmountInputValue(input.value);
  input.value = formatted;

  let nextCursor = 0;
  let countedDigits = 0;
  while (nextCursor < formatted.length && countedDigits < digitsBeforeCursor) {
    if (/\d/.test(formatted[nextCursor])) countedDigits += 1;
    nextCursor += 1;
  }
  const decimalIndex = formatted.indexOf(".");
  if (decimalBeforeCursor && decimalIndex >= 0) nextCursor = Math.max(nextCursor, decimalIndex + 1);
  input.setSelectionRange(nextCursor, nextCursor);
}

document.querySelectorAll(".amount-mask").forEach((input) => {
  input.addEventListener("input", () => applyAmountMask(input));
});

function parseReceiptAmount(value) {
  const normalized = value.replace(/[\s]/g, "");
  if (normalized.includes(",")) {
    const [whole, fraction = ""] = normalized.split(",");
    return parseAmount(`${whole.replace(/\./g, "")}.${fraction.slice(0, 2)}`);
  }
  return parseAmount(normalized.replace(/\./g, ""));
}

function isIncomeType(type) {
  return type === "income";
}

// Read the amount beside a total label, avoiding unrelated prices elsewhere on the receipt.
function extractReceiptTotal(text) {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const totalLabels = [
    /\b(?:GRAND\s*TOTAL|TOTAL\s*(?:BAYAR|TAGIHAN|PEMBAYARAN|AMOUNT)|JUMLAH\s*(?:BAYAR|TOTAL)|AMOUNT\s*DUE|BALANCE\s*DUE|PAYABLE)\b/i,
    /\bTOTAL\b/i,
    /^JUMLAH\b/i,
  ];

  for (const labelPattern of totalLabels) {
    for (let index = 0; index < lines.length; index += 1) {
      if (!labelPattern.test(lines[index])) continue;
      const candidates = [lines[index], lines[index + 1] || ""];
      for (const candidate of candidates) {
        const amounts = [...candidate.matchAll(/\d[\d.,\s]*/g)];
        if (amounts.length === 0) continue;
        const amount = parseReceiptAmount(amounts.at(-1)[0]);
        if (amount !== null) return amount;
      }
    }
  }

  return null;
}

function setReceiptStatus(message, isError = false) {
  receiptStatus.textContent = message;
  receiptStatus.classList.toggle("is-error", isError);
}

receiptInput.addEventListener("change", () => {
  const file = receiptInput.files?.[0];
  scanReceiptButton.disabled = !file;
  receiptFileName.textContent = file ? file.name : "No receipt selected";
  setReceiptStatus("");
});

scanReceiptButton.addEventListener("click", async () => {
  const file = receiptInput.files?.[0];
  if (!file) return;
  if (!window.Tesseract) {
    setReceiptStatus("Receipt scanner unavailable. Check your internet connection and reload.", true);
    return;
  }

  scanReceiptButton.disabled = true;
  setReceiptStatus("Reading receipt...");
  try {
    const result = await window.Tesseract.recognize(file, "eng+ind", {
      logger: (progress) => {
        if (progress.status === "recognizing text") {
          setReceiptStatus(`Reading receipt... ${Math.round(progress.progress * 100)}%`);
        }
      },
    });
    const total = extractReceiptTotal(result.data.text);
    if (total === null) {
      setReceiptStatus("Could not find a labelled total. Enter the amount manually.", true);
      return;
    }

    document.querySelector("#amount").value = formatAmountInputValue(total.toFixed(2));
    setReceiptStatus(`Found ${formatCurrency(total)}. Check the amount before adding.`);
  } catch {
    setReceiptStatus("Could not read this photo. Try a clearer, well-lit image.", true);
  } finally {
    scanReceiptButton.disabled = false;
  }
});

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
  renderAllocation();
  renderMonthlySummary();
  renderHistory();
}

function renderAllocation() {
  const totalsByType = new Map(ALLOCATION_TYPES.map(({ type }) => [type, 0]));
  for (const transaction of transactions) {
    totalsByType.set(transaction.type, (totalsByType.get(transaction.type) || 0) + transaction.amount);
  }

  const totalIncome = totalsByType.get("income") || 0;
  document.querySelector("#allocation-total").textContent = formatCurrency(totalIncome);
  const list = document.querySelector("#allocation-list");
  list.replaceChildren();

  for (const { type, label } of ALLOCATION_TYPES) {
    const amount = totalsByType.get(type) || 0;
    const percentage = totalIncome > 0 ? (amount / totalIncome) * 100 : 0;
    const row = document.createElement("div");
    row.className = "allocation-row";
    row.dataset.type = type;

    const name = document.createElement("span");
    name.className = "allocation-name";
    name.textContent = label;

    const total = document.createElement("strong");
    total.className = "allocation-amount";
    total.textContent = formatCurrency(amount);

    const percent = document.createElement("span");
    percent.className = "allocation-percent";
    percent.textContent = `${new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 }).format(percentage)}%`;

    const track = document.createElement("div");
    track.className = "allocation-track";
    track.setAttribute("aria-hidden", "true");
    const fill = document.createElement("span");
    fill.className = "allocation-fill";
    fill.style.width = `${percentage}%`;
    track.append(fill);

    row.append(name, total, percent, track);
    list.append(row);
  }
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

function renderVehicleDashboard() {
  const totalDistance = vehicleTrips.reduce((sum, trip) => sum + trip.jarakTempuh, 0);
  const totalSpend = vehicleTrips.reduce((sum, trip) => sum + trip.amountSolar, 0);
  const totalLiters = vehicleTrips.reduce((sum, trip) => sum + trip.totalLiter, 0);
  const intervalLiters = vehicleTrips.reduce((sum, trip) => sum + (trip.jarakTempuh > 0 ? trip.totalLiter : 0), 0);
  const averageEfficiency = intervalLiters > 0 ? totalDistance / intervalLiters : 0;

  document.querySelector("#trip-total-distance").textContent = `${formatIdNumber(totalDistance)} km`;
  document.querySelector("#trip-total-spend").textContent = formatCurrency(totalSpend);
  document.querySelector("#trip-total-liters").textContent = `${formatIdNumber(totalLiters)} L`;
  document.querySelector("#trip-average-efficiency").textContent = `${formatIdNumber(averageEfficiency)} km/L`;
  document.querySelector("#journey-count").textContent = String(vehicleTrips.length);

  const list = document.querySelector("#journey-list");
  list.replaceChildren();
  document.querySelector("#journey-empty").hidden = vehicleTrips.length > 0;

  for (const trip of vehicleTrips) {
    const row = document.createElement("tr");
    const values = [
      formatDate(trip.tanggal),
      formatIdNumber(trip.kmAwal),
      formatIdNumber(trip.kmAkhir),
      `${formatIdNumber(trip.jarakTempuh)} km`,
      formatCurrency(trip.amountSolar),
      formatCurrency(trip.hargaPerLiter),
      `${formatIdNumber(trip.totalLiter)} L`,
      trip.jarakTempuh > 0 ? `${formatIdNumber(trip.kmPerLiter)} km/L` : "—",
    ];
    values.forEach((value, index) => {
      const cell = document.createElement("td");
      cell.textContent = value;
      if (index > 0) cell.className = "align-right";
      row.append(cell);
    });
    list.append(row);
  }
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
    const actionButtons = document.createElement("div");
    actionButtons.className = "transaction-row-actions";
    const editButton = document.createElement("button");
    editButton.className = "edit-button";
    editButton.type = "button";
    editButton.textContent = "Edit";
    editButton.setAttribute("aria-label", `Edit ${transaction.description}`);
    editButton.disabled = transaction.createdBy !== currentUser?.id;
    if (editButton.disabled) editButton.title = "Only the creator can edit this transaction";
    editButton.addEventListener("click", () => editTransaction(transaction.id));

    const deleteButton = document.createElement("button");
    deleteButton.className = "delete-button";
    deleteButton.type = "button";
    deleteButton.textContent = "×";
    deleteButton.setAttribute("aria-label", `Delete ${transaction.description}`);
    deleteButton.disabled = transaction.createdBy !== currentUser?.id;
    if (deleteButton.disabled) deleteButton.title = "Only the creator can delete this transaction";
    deleteButton.addEventListener("click", () => deleteTransaction(transaction.id));
    actionButtons.append(editButton, deleteButton);
    actionCell.append(actionButtons);

    row.append(dateCell, descriptionCell, typeCell, amountCell, balanceCell, actionCell);
    transactionList.append(row);
  }
}

function editTransaction(id) {
  const transaction = transactions.find((item) => item.id === id);
  if (!transaction || transaction.createdBy !== currentUser?.id) return;

  editingTransactionId = id;
  transactionForm.elements.type.value = transaction.type;
  transactionForm.elements.description.value = transaction.description;
  transactionForm.elements.amount.value = formatAmountInputValue(transaction.amount.toFixed(2));
  transactionForm.elements.date.value = transaction.date;
  solarKmCurrentInput.value = transaction.kmAkhir == null ? "" : formatIdInput(transaction.kmAkhir);
  transactionHeading.textContent = "Edit transaction";
  transactionSubmit.innerHTML = 'Save changes <span aria-hidden="true">→</span>';
  cancelEditButton.hidden = false;
  updateSolarTripFields();
  transactionForm.scrollIntoView({ behavior: "smooth", block: "center" });
  transactionForm.elements.description.focus();
}
function resetTransactionEditor() {
  editingTransactionId = null;
  transactionForm.reset();
  transactionHeading.textContent = "Add a transaction";
  transactionSubmit.innerHTML = 'Add transaction <span aria-hidden="true">→</span>';
  cancelEditButton.hidden = true;
  document.querySelector("#transaction-date").value = getLocalDateString();
  updateSolarTripFields();
  showMessage(document.querySelector("#transaction-message"), "");
}

cancelEditButton.addEventListener("click", resetTransactionEditor);

async function deleteTransaction(id) {
  const transaction = transactions.find((item) => item.id === id);
  if (!transaction || transaction.createdBy !== currentUser?.id || !window.confirm(`Delete “${transaction.description}” from your history?`)) return;

  const { error } = await supabaseClient.from("transactions").delete().eq("id", id);
  if (error) {
    showMessage(transactionMessage, "Could not delete the shared transaction.", true);
    return;
  }
  if (editingTransactionId === id) resetTransactionEditor();
  await Promise.all([loadSharedTransactions(), loadSharedVehicleTrips()]);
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

document.querySelector("#fuel-settings-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const price = parseIdNumber(document.querySelector("#fuel-price-setting").value);
  const dashboardTitle = document.querySelector("#dashboard-title-setting").value.trim();
  const dashboardSubtitle = document.querySelector("#dashboard-subtitle-setting").value.trim();
  if (price === null || price <= 0) {
    showMessage(document.querySelector("#fuel-setting-message"), "Fuel price must be greater than 0.", true);
    return;
  }
  if (!dashboardTitle || !dashboardSubtitle) {
    showMessage(document.querySelector("#fuel-setting-message"), "Dashboard title and subtitle cannot be empty.", true);
    return;
  }

  const { error } = await supabaseClient.from("vehicle_settings").upsert({
    id: "default",
    harga_per_liter: price,
    dashboard_title: dashboardTitle,
    dashboard_subtitle: dashboardSubtitle,
    updated_by: currentUser.id,
  });
  if (error) {
    showMessage(document.querySelector("#fuel-setting-message"), `Could not save fuel price: ${error.message}`, true);
    return;
  }

  currentFuelPrice = price;
  currentDashboardTitle = dashboardTitle;
  currentDashboardSubtitle = dashboardSubtitle;
  applyDashboardCopy();
  solarPriceDisplay.textContent = `${formatCurrency(currentFuelPrice)} / L`;
  updateSolarTripFields();
  updateJourneyPreview();
  showMessage(document.querySelector("#fuel-setting-message"), "Shared fuel price saved.");
});

document.querySelector("#reset-all-button").addEventListener("click", async (event) => {
  if (!window.confirm("This permanently deletes all shared money transactions and vehicle trips for every account. Settings will remain saved.")) return;
  if (window.prompt('Type RESET to permanently clear the shared transaction history.') !== "RESET") {
    showMessage(document.querySelector("#reset-all-message"), "Reset cancelled.");
    return;
  }

  const button = event.currentTarget;
  button.disabled = true;
  button.textContent = "Resetting...";
  try {
    const { error } = await supabaseClient.rpc("reset_shared_transactions", { p_confirmation: "RESET" });
    if (error) {
      showMessage(document.querySelector("#reset-all-message"), `Reset failed: ${error.message}`, true);
      return;
    }

    transactions = [];
    vehicleTrips = [];
    loadedUserId = currentUser.id;
    resetTransactionEditor();
    topupForm.reset();
    renderDashboard();
    renderVehicleDashboard();
    showMessage(document.querySelector("#reset-all-message"), "All shared transactions and trips were reset. Settings remain saved.");
  } catch {
    showMessage(document.querySelector("#reset-all-message"), "Could not reach Supabase. No reset was confirmed.", true);
  } finally {
    button.disabled = false;
    button.textContent = "Reset all data";
  }
});

document.querySelector("#export-trips-button").addEventListener("click", () => {
  if (!window.XLSX) {
    showMessage(document.querySelector("#journey-message"), "Excel export is unavailable. Check your internet connection and reload.", true);
    return;
  }

  const rows = vehicleTrips.map((trip) => ({
    Tanggal: trip.tanggal,
    "KM Sebelumnya": trip.kmAwal,
    "KM Saat Ini": trip.kmAkhir,
    "Jarak Tempuh (KM)": trip.jarakTempuh,
    "Amount Solar (Rp)": trip.amountSolar,
    "Harga per Liter (Rp)": trip.hargaPerLiter,
    "Total Liter": trip.totalLiter,
    "Konsumsi (KM/L)": trip.kmPerLiter,
  }));
  const workbook = window.XLSX.utils.book_new();
  const worksheet = window.XLSX.utils.json_to_sheet(rows);
  window.XLSX.utils.book_append_sheet(workbook, worksheet, "Vehicle Trips");
  window.XLSX.writeFile(workbook, `vehicle-trips-${getLocalDateString()}.xlsx`);
});

transactionForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const formData = new FormData(transactionForm);
  const amount = parseAmount(formData.get("amount"));
  if (amount === null) {
    showMessage(document.querySelector("#transaction-message"), "Enter an amount greater than zero with up to two decimals.", true);
    return;
  }

  const updatedFields = {
    type: String(formData.get("type")),
    description: String(formData.get("description")).trim(),
    amount,
    date: String(formData.get("date")),
  };
  const wasEditing = Boolean(editingTransactionId);
  const isSolar = updatedFields.type === "Solar";
  let kmAwal = null;
  let kmAkhir = null;
  let solarFuelPrice = null;

  if (isSolar) {
    kmAkhir = parseIdNumber(solarKmCurrentInput.value);
    const previousOdometer = getPreviousSolarOdometer(editingTransactionId);
    if (kmAkhir === null || (previousOdometer !== null && kmAkhir < previousOdometer)) {
      showMessage(transactionMessage, "KM Saat Ini tidak boleh lebih rendah dari odometer Solar sebelumnya.", true);
      return;
    }
    kmAwal = previousOdometer ?? kmAkhir;

    const existing = transactions.find((item) => item.id === editingTransactionId);
    solarFuelPrice = existing?.type === "Solar" && existing.hargaPerLiterSolar > 0
      ? existing.hargaPerLiterSolar
      : currentFuelPrice;
    if (!(solarFuelPrice > 0)) {
      showMessage(transactionMessage, "Harga Solar per Liter harus lebih besar dari 0.", true);
      return;
    }
  }

  const remoteFields = {
    created_by: currentUser.id,
    description: updatedFields.description,
    type: updatedFields.type,
    amount: updatedFields.amount,
    transaction_date: updatedFields.date,
    km_awal: isSolar ? kmAwal : null,
    km_akhir: isSolar ? kmAkhir : null,
    harga_per_liter_solar: isSolar ? solarFuelPrice : null,
    solar_trip_required: isSolar,
  };
  const result = wasEditing
    ? await supabaseClient.from("transactions").update(remoteFields).eq("id", editingTransactionId).select("id").single()
    : await supabaseClient.from("transactions").insert(remoteFields).select("id").single();
  if (result.error) {
    showMessage(transactionMessage, getTransactionSaveErrorMessage(result.error), true);
    return;
  }
  await loadSharedTransactions();
  await loadSharedVehicleTrips();
  resetTransactionEditor();
  showMessage(transactionMessage, isSolar
    ? `Solar transaction and journey ${wasEditing ? "updated" : "saved"}.`
    : wasEditing ? "Transaction updated." : "Transaction added.");
});

topupForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const amount = parseAmount(new FormData(topupForm).get("amount"));
  if (amount === null) {
    showMessage(document.querySelector("#topup-message"), "Enter an amount greater than zero with up to two decimals.", true);
    return;
  }

  const { error } = await supabaseClient.from("transactions").insert({
    created_by: currentUser.id,
    description: "Top up",
    type: "income",
    amount,
    transaction_date: getLocalDateString(),
  });
  if (error) {
    showMessage(document.querySelector("#topup-message"), "Could not save the top-up to the shared ledger.", true);
    return;
  }
  await loadSharedTransactions();
  showMessage(document.querySelector("#topup-message"), `${formatCurrency(amount)} added to the shared balance.`);
  topupForm.reset();
});

document.querySelectorAll(".quick-amount").forEach((button) => {
  button.addEventListener("click", () => {
    document.querySelector("#topup-amount").value = formatAmountInputValue(button.dataset.amount);
    document.querySelector("#topup-amount").focus();
  });
});

filterSelect.addEventListener("change", renderHistory);
exportButton.addEventListener("click", exportCsv);
document.querySelector("#today-label").textContent = new Intl.DateTimeFormat("en-ID", { weekday: "short", day: "numeric", month: "short", year: "numeric" }).format(new Date());
document.querySelector("#transaction-date").value = getLocalDateString();
document.querySelector("#fuel-price-setting").value = formatIdInput(DEFAULT_FUEL_PRICE);
solarPriceDisplay.textContent = `${formatCurrency(DEFAULT_FUEL_PRICE)} / L`;
updateSolarTripFields();
renderDashboard();
renderVehicleDashboard();
initializeSupabaseAuth();