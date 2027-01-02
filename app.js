const config = window.BESTLAUNDRY_EMPLOYEE_CONFIG;
const supabaseClient = window.supabase.createClient(config.SUPABASE_URL, config.SUPABASE_ANON_KEY);

let currentUser = null;
let ownerInfo = null;
let branch = null;
let branchEmployees = [];
let shifts = [];
let shiftRotations = [];
let shiftOverrides = [];
let packages = [];
let customers = [];
let transactions = [];
let txFilter = "active";
let toastTimer = null;
let customerModalCallback = null;
let realtimeChannel = null;
const refreshTimers = {};

function scheduleRefresh(key, fn, delay = 200) {
  clearTimeout(refreshTimers[key]);
  refreshTimers[key] = setTimeout(() => {
    Promise.resolve(fn()).catch(() => {});
  }, delay);
}

const $ = (id) => document.getElementById(id);
const rupiah = (value) => new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(value || 0);
const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" }[char]));
const normalizePhone = (value) => String(value || "").replace(/\D+/g, "");
const maskPhone = (value) => {
  const digits = normalizePhone(value);
  if (!digits) return "-";
  if (digits.length <= 4) return digits;
  return `*****${digits.slice(-4)}`;
};
const formatWaUrl = (value) => {
  let digits = normalizePhone(value);
  if (!digits) return "";
  if (digits.startsWith("0")) digits = `62${digits.slice(1)}`;
  else if (!digits.startsWith("62")) digits = `62${digits}`;
  return `https://wa.me/${digits}`;
};
const formatOwnerLabel = (info) => {
  const firstName = String(info?.first_name || "").trim();
  if (!firstName) return "pemilik laundry";
  const prefix = info?.gender === "Laki-laki" ? "Pak" : info?.gender === "Perempuan" ? "Bu" : "";
  return prefix ? `${prefix} ${firstName}` : firstName;
};

const PAGE_TITLES = {
  laundry: "Daftar Laundry",
  "laundry-add": "Tambah Laundry",
  customers: "Pelanggan"
};

const NAV_OWNER = {
  "laundry-add": "laundry"
};

function showToast(message, type = "success") {
  const el = $("toast");
  if (!el) return;
  el.textContent = message;
  el.className = `toast ${type}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add("hidden"), 3200);
}

function setBusy(button, busy, busyText) {
  if (!button) return;
  if (busy) {
    button.dataset.originalText = button.textContent;
    button.textContent = busyText;
    button.disabled = true;
  } else {
    if (button.dataset.originalText) button.textContent = button.dataset.originalText;
    button.disabled = false;
  }
}

let confirmResolver = null;
function showConfirm({ title = "Konfirmasi", message = "", confirmText = "Ya, lanjutkan", danger = false }) {
  $("confirm-modal-title").textContent = title;
  $("confirm-modal-message").textContent = message;
  const okBtn = $("confirm-ok");
  okBtn.textContent = confirmText;
  okBtn.classList.toggle("danger", danger);
  okBtn.classList.toggle("primary", !danger);
  $("confirm-modal").classList.remove("hidden");
  return new Promise((resolve) => {
    confirmResolver = resolve;
  });
}

function resolveConfirm(result) {
  $("confirm-modal").classList.add("hidden");
  if (confirmResolver) {
    const done = confirmResolver;
    confirmResolver = null;
    done(result);
  }
}

$("confirm-cancel").addEventListener("click", () => resolveConfirm(false));
$("confirm-ok").addEventListener("click", () => resolveConfirm(true));
$("confirm-modal").addEventListener("click", (event) => {
  if (event.target === $("confirm-modal")) resolveConfirm(false);
});

function navigateTo(pageKey) {
  if (!PAGE_TITLES[pageKey]) return;
  const navKey = NAV_OWNER[pageKey] || pageKey;
  document.querySelectorAll(".nav-button").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.page === navKey);
  });
  document.querySelectorAll(".page").forEach((page) => page.classList.add("hidden"));
  $(`page-${pageKey}`).classList.remove("hidden");
  $("page-title").textContent = PAGE_TITLES[pageKey];
  window.scrollTo({ top: 0, behavior: "smooth" });
}

document.querySelectorAll(".nav-button").forEach((btn) => {
  btn.addEventListener("click", () => navigateTo(btn.dataset.page));
});
document.querySelectorAll("[data-go-page]").forEach((btn) => {
  btn.addEventListener("click", () => navigateTo(btn.dataset.goPage));
});

function openOptionPicker({ title, options, selectedValue, onSelect, emptyHtml }) {
  $("option-picker-title").textContent = title;
  const list = $("option-picker-list");
  list.innerHTML = options.map((opt) => {
    const selected = opt.value === selectedValue;
    return `
      <button type="button" class="picker-option ${selected ? "selected" : ""}" data-pick-value="${escapeHtml(opt.value)}">
        <span class="picker-option-info">
          <span class="picker-option-name">${escapeHtml(opt.label)}</span>
          ${opt.sublabel ? `<span class="picker-option-sub">${escapeHtml(opt.sublabel)}</span>` : ""}
        </span>
        ${selected ? `<span class="picker-option-check">✓</span>` : ""}
      </button>
    `;
  }).join("") || (emptyHtml || `<p class="hint">Belum ada pilihan tersedia.</p>`);

  list.querySelectorAll("[data-pick-value]").forEach((btn) => {
    btn.addEventListener("click", () => {
      $("option-picker-modal").classList.add("hidden");
      onSelect(btn.dataset.pickValue);
    });
  });

  $("option-picker-modal").classList.remove("hidden");
}

$("option-picker-close").addEventListener("click", () => $("option-picker-modal").classList.add("hidden"));
$("option-picker-modal").addEventListener("click", (event) => {
  if (event.target === $("option-picker-modal")) $("option-picker-modal").classList.add("hidden");
});

function showLogin(message = "") {
  $("loading").classList.add("hidden");
  $("app").classList.add("hidden");
  $("login-screen").classList.remove("hidden");
  $("login-error").textContent = message;
}

async function cleanupRejectedBranchUser() {
  try {
    const { data: { session } } = await supabaseClient.auth.getSession();
    if (!session?.access_token) return;
    await fetch(`${config.SUPABASE_URL}/functions/v1/cleanup-rejected-branch-user`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${session.access_token}`,
        apikey: config.SUPABASE_ANON_KEY,
        "Content-Type": "application/json"
      }
    });
  } catch {
    // Non-blocking: tetap lanjut signOut dan tampilkan pesan penolakan
  }
}

async function init() {
  const { data: { session } } = await supabaseClient.auth.getSession();
  if (!session) return showLogin();
  await loadBranchSession(session.user);
}

async function loadBranchSession(user) {
  currentUser = user;
  const email = String(user.email || "").trim().toLowerCase();

  // Tolak jika Gmail yang dipakai adalah Gmail pemilik laundry
  const { data: ownerCheck, error: ownerCheckError } = await supabaseClient
    .from("owners")
    .select("id")
    .eq("auth_user_id", user.id)
    .maybeSingle();

  if (ownerCheckError) {
    await supabaseClient.auth.signOut();
    return showLogin(`Gagal memeriksa akun: ${ownerCheckError.message}`);
  }
  if (ownerCheck) {
    await supabaseClient.auth.signOut();
    return showLogin("Akun Google pemilik tidak dapat digunakan di aplikasi cabang. Silakan masuk menggunakan Gmail laundry/cabang.");
  }

  // Pastikan Gmail terdaftar pada salah satu cabang
  const { data: branchData, error: branchError } = await supabaseClient
    .from("branches")
    .select("*")
    .ilike("branch_email", email)
    .maybeSingle();

  if (branchError) {
    await supabaseClient.auth.signOut();
    return showLogin(`Gagal memuat data cabang: ${branchError.message}`);
  }
  if (!branchData) {
    await cleanupRejectedBranchUser();
    await supabaseClient.auth.signOut();
    return showLogin(`Akun Google (${email}) belum terdaftar sebagai akun cabang laundry. Hubungi pemilik laundry.`);
  }

  branch = branchData;
  const { data: ownerData } = await supabaseClient
    .from("owners")
    .select("first_name, last_name, phone, gender")
    .eq("id", branch.owner_id)
    .maybeSingle();
  ownerInfo = ownerData || null;

  $("employee-name-display").textContent = branch.laundry_name || "BestLaundry";
  $("employee-branch-display").textContent = `Cabang ${branch.name}`;
  $("topbar-branch").textContent = `${branch.laundry_name || "Laundry"} · Cabang ${branch.name}`;

  $("loading").classList.add("hidden");
  $("login-screen").classList.add("hidden");
  $("app").classList.remove("hidden");

  await Promise.all([loadPackages(), loadCustomers(), loadBranchEmployees(), loadBranchSchedules()]);
  await loadTransactions();
  setupBranchRealtime();
}

function pad2(n) {
  return String(n).padStart(2, "0");
}

function toIsoDate(date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function diffDaysIso(fromIso, toIso) {
  const [fy, fm, fd] = fromIso.split("-").map(Number);
  const [ty, tm, td] = toIso.split("-").map(Number);
  return Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86400000);
}

function timeToMinutes(hhmm) {
  const [h = 0, m = 0] = String(hhmm || "00:00").split(":").map(Number);
  return h * 60 + m;
}

async function loadBranchSchedules() {
  const [shiftsRes, rotRes, ovrRes] = await Promise.all([
    supabaseClient.from("shifts").select("*").eq("branch_id", branch.id).order("start_time").order("name"),
    supabaseClient.from("shift_rotations").select("*").eq("branch_id", branch.id).order("step_order"),
    supabaseClient.from("shift_overrides").select("*").eq("branch_id", branch.id)
  ]);
  shifts = shiftsRes.error ? [] : (shiftsRes.data || []);
  shiftRotations = rotRes.error ? [] : (rotRes.data || []);
  shiftOverrides = ovrRes.error ? [] : (ovrRes.data || []);
}

function getScheduledForDate(shift, isoDate) {
  const override = shiftOverrides.find((o) => o.shift_id === shift.id && o.work_date === isoDate);
  if (override) {
    return Array.isArray(override.employee_ids) ? override.employee_ids : [];
  }
  const steps = shiftRotations
    .filter((r) => r.shift_id === shift.id)
    .sort((a, b) => a.step_order - b.step_order);
  if (!steps.length) return [];
  const startIso = shift.cycle_start_date || isoDate;
  const diff = diffDaysIso(startIso, isoDate);
  const idx = ((diff % steps.length) + steps.length) % steps.length;
  return Array.isArray(steps[idx].employee_ids) ? steps[idx].employee_ids : [];
}

function getCurrentShiftWorkers() {
  if (!shifts.length) {
    return { hasShifts: false, activeShifts: [], workers: branchEmployees };
  }
  const now = new Date();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const todayIso = toIsoDate(now);

  const activeShifts = shifts.filter((s) => {
    const startMin = timeToMinutes(s.start_time);
    const endMin = timeToMinutes(s.end_time);
    if (startMin === endMin) return true;
    if (startMin < endMin) return nowMin >= startMin && nowMin < endMin;
    // Shift lintas tengah malam (misal 22:00 - 06:00)
    return nowMin >= startMin || nowMin < endMin;
  });

  if (!activeShifts.length) {
    return { hasShifts: true, activeShifts: [], workers: [] };
  }

  const workerIdSet = new Set();
  const workerShiftLabel = new Map();
  activeShifts.forEach((shift) => {
    const ids = getScheduledForDate(shift, todayIso);
    ids.forEach((id) => {
      workerIdSet.add(id);
      if (!workerShiftLabel.has(id)) workerShiftLabel.set(id, []);
      workerShiftLabel.get(id).push(`${shift.name} (${shift.start_time}–${shift.end_time})`);
    });
  });

  const workers = branchEmployees
    .filter((emp) => workerIdSet.has(emp.id))
    .map((emp) => ({
      ...emp,
      shiftLabel: (workerShiftLabel.get(emp.id) || []).join(", ")
    }));

  return { hasShifts: true, activeShifts, workers };
}

async function loadBranchEmployees() {
  const { data, error } = await supabaseClient
    .from("employees")
    .select("id, name, is_active")
    .eq("branch_id", branch.id)
    .eq("is_active", true)
    .order("name");
  if (error) {
    branchEmployees = [];
    return;
  }
  branchEmployees = data || [];
}

function setupBranchRealtime() {
  if (!branch || realtimeChannel) return;
  const ownerFilter = `owner_id=eq.${branch.owner_id}`;
  realtimeChannel = supabaseClient
    .channel(`branch-realtime-${branch.id}`)
    .on("postgres_changes", { event: "UPDATE", schema: "public", table: "branches", filter: `id=eq.${branch.id}` }, async (payload) => {
      if (payload.new) {
        const nextEmail = String(payload.new.branch_email || "").trim().toLowerCase();
        const myEmail = String(currentUser?.email || "").trim().toLowerCase();
        if (!nextEmail || nextEmail !== myEmail) {
          await supabaseClient.auth.signOut();
          showLogin("Akses Gmail untuk cabang ini telah diubah oleh pemilik laundry.");
          return;
        }
        branch = payload.new;
        $("employee-name-display").textContent = branch.laundry_name || "BestLaundry";
        $("employee-branch-display").textContent = `Cabang ${branch.name}`;
        $("topbar-branch").textContent = `${branch.laundry_name || "Laundry"} · Cabang ${branch.name}`;
      }
    })
    .on("postgres_changes", { event: "*", schema: "public", table: "packages", filter: `branch_id=eq.${branch.id}` }, () => {
      scheduleRefresh("packages", async () => {
        await loadPackages();
        renderTransactions();
        updatePricePreview();
      });
    })
    .on("postgres_changes", { event: "*", schema: "public", table: "package_statuses" }, () => {
      scheduleRefresh("packages", async () => {
        await loadPackages();
        renderTransactions();
        updatePricePreview();
      });
    })
    .on("postgres_changes", { event: "*", schema: "public", table: "customers", filter: ownerFilter }, () => {
      scheduleRefresh("customers", loadCustomers);
    })
    .on("postgres_changes", { event: "*", schema: "public", table: "transactions", filter: `branch_id=eq.${branch.id}` }, () => {
      scheduleRefresh("transactions", loadTransactions);
    })
    .on("postgres_changes", { event: "*", schema: "public", table: "employees", filter: `branch_id=eq.${branch.id}` }, () => {
      scheduleRefresh("branch-employees", loadBranchEmployees);
    })
    .on("postgres_changes", { event: "*", schema: "public", table: "shifts", filter: `branch_id=eq.${branch.id}` }, () => {
      scheduleRefresh("branch-schedules", loadBranchSchedules);
    })
    .on("postgres_changes", { event: "*", schema: "public", table: "shift_rotations", filter: `branch_id=eq.${branch.id}` }, () => {
      scheduleRefresh("branch-schedules", loadBranchSchedules);
    })
    .on("postgres_changes", { event: "*", schema: "public", table: "shift_overrides", filter: `branch_id=eq.${branch.id}` }, () => {
      scheduleRefresh("branch-schedules", loadBranchSchedules);
    })
    .on("postgres_changes", { event: "UPDATE", schema: "public", table: "owners", filter: `id=eq.${branch.owner_id}` }, (payload) => {
      if (payload.new) ownerInfo = payload.new;
    })
    .subscribe();
}

$("google-login").addEventListener("click", async () => {
  $("login-error").textContent = "";
  const button = $("google-login");
  setBusy(button, true, "Mengarahkan...");
  const redirectTo = window.location.origin;
  const { error } = await supabaseClient.auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo }
  });
  if (error) {
    $("login-error").textContent = error.message;
    setBusy(button, false);
  }
});

async function signOut() {
  const confirmed = await showConfirm({
    title: "Keluar dari akun?",
    message: "Anda perlu masuk kembali menggunakan Gmail cabang untuk mengelola laundry.",
    confirmText: "Ya, keluar",
    danger: true
  });
  if (!confirmed) return;
  await supabaseClient.auth.signOut();
  location.reload();
}

$("logout").addEventListener("click", signOut);
$("mobile-logout").addEventListener("click", signOut);

async function loadPackages() {
  const { data, error } = await supabaseClient
    .from("packages")
    .select("*, package_statuses(status_name, sort_order)")
    .eq("branch_id", branch.id)
    .order("name");
  if (error) {
    $("laundry-error").textContent = error.message;
    return;
  }
  packages = (data || []).map((pkg) => ({
    ...pkg,
    ordered_statuses: (pkg.package_statuses || [])
      .slice()
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((s) => s.status_name)
  }));
}

async function loadCustomers() {
  const { data, error } = await supabaseClient
    .from("customers")
    .select("*")
    .eq("owner_id", branch.owner_id)
    .order("created_at", { ascending: false });
  if (error) {
    $("customer-error").textContent = error.message;
    return;
  }
  customers = data || [];
  renderCustomerList();
}

function renderCustomerList() {
  const q = $("customer-list-search").value.trim().toLowerCase();
  const qDigits = normalizePhone(q);
  const filtered = customers.filter((c) => {
    if (!q) return true;
    const matchName = (c.name || "").toLowerCase().includes(q);
    const matchPhone = qDigits && normalizePhone(c.phone).includes(qDigits);
    return matchName || matchPhone;
  });

  $("customer-list").innerHTML = filtered.map((c) => `
    <tr>
      <td>${escapeHtml(c.name)}</td>
      <td>${escapeHtml(maskPhone(c.phone))}</td>
    </tr>
  `).join("") || `<tr><td colspan="2" class="empty-cell">${q ? "Pelanggan tidak ditemukan." : "Belum ada pelanggan."}</td></tr>`;
}

$("customer-list-search").addEventListener("input", renderCustomerList);

function openCustomerModal({ prefillQuery = "", onCreated = null } = {}) {
  $("customer-modal-error").textContent = "";
  $("customer-form").reset();
  const digits = normalizePhone(prefillQuery);
  if (prefillQuery) {
    if (digits.length >= 3 && digits.length >= prefillQuery.replace(/\s+/g, "").length - 1) {
      $("new-customer-phone").value = prefillQuery;
    } else {
      $("new-customer-name").value = prefillQuery;
    }
  }
  customerModalCallback = onCreated;
  $("customer-modal").classList.remove("hidden");
  setTimeout(() => ($("new-customer-name").value ? $("new-customer-phone") : $("new-customer-name")).focus(), 40);
}

function closeCustomerModal() {
  $("customer-modal").classList.add("hidden");
  customerModalCallback = null;
}

$("open-customer-modal").addEventListener("click", () => openCustomerModal());
$("customer-modal-close").addEventListener("click", closeCustomerModal);
$("customer-modal-cancel").addEventListener("click", closeCustomerModal);
$("customer-modal").addEventListener("click", (event) => {
  if (event.target === $("customer-modal")) closeCustomerModal();
});

$("customer-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  $("customer-modal-error").textContent = "";
  const button = $("customer-submit");
  const name = $("new-customer-name").value.trim();
  const phone = $("new-customer-phone").value.trim();
  if (!name || !phone) {
    $("customer-modal-error").textContent = "Nama dan nomor telp/WA wajib diisi.";
    return;
  }

  setBusy(button, true, "Menyimpan...");
  try {
    const { data, error } = await supabaseClient
      .from("customers")
      .insert({ owner_id: branch.owner_id, branch_id: branch.id, name, phone })
      .select("*")
      .single();
    if (error) {
      $("customer-modal-error").textContent = error.message;
      return;
    }
    customers.unshift(data);
    renderCustomerList();
    const cb = customerModalCallback;
    closeCustomerModal();
    showToast(`Pelanggan "${data.name}" ditambahkan.`);
    if (cb) cb(data);
  } finally {
    setBusy(button, false);
  }
});

// Add Laundry: Customer search by name or last 4 digits
function selectCustomer(customer) {
  $("selected-customer-id").value = customer.id;
  $("selected-customer-name").textContent = customer.name;
  $("selected-customer-phone").textContent = maskPhone(customer.phone);
  $("selected-customer-box").classList.remove("hidden");
  $("customer-search-wrap").classList.add("hidden");
  $("customer-search-results").classList.add("hidden");
}

function clearSelectedCustomer() {
  $("selected-customer-id").value = "";
  $("selected-customer-box").classList.add("hidden");
  $("customer-search-wrap").classList.remove("hidden");
  $("customer-search").value = "";
  $("customer-search-results").classList.add("hidden");
  $("customer-search").focus();
}

$("clear-selected-customer").addEventListener("click", clearSelectedCustomer);

$("customer-search").addEventListener("input", () => {
  const raw = $("customer-search").value.trim();
  const box = $("customer-search-results");
  if (!raw) {
    box.classList.add("hidden");
    box.innerHTML = "";
    return;
  }

  const qLower = raw.toLowerCase();
  const qDigits = normalizePhone(raw);
  const matches = customers.filter((c) => {
    const nameMatch = (c.name || "").toLowerCase().includes(qLower);
    const phoneDigits = normalizePhone(c.phone);
    const phoneMatch = qDigits && (phoneDigits.endsWith(qDigits) || phoneDigits.includes(qDigits));
    return nameMatch || phoneMatch;
  });

  if (matches.length) {
    box.innerHTML = matches.slice(0, 6).map((c) => `
      <button type="button" class="search-result-item" data-select-customer="${c.id}">
        <span class="search-result-info">
          <strong>${escapeHtml(c.name)}</strong>
          <span>${escapeHtml(maskPhone(c.phone))}</span>
        </span>
        <span class="hint">Pilih</span>
      </button>
    `).join("");
    box.querySelectorAll("[data-select-customer]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const cust = customers.find((item) => item.id === btn.dataset.selectCustomer);
        if (cust) selectCustomer(cust);
      });
    });
  } else {
    box.innerHTML = `
      <div class="search-empty">
        <span class="hint">Pelanggan "${escapeHtml(raw)}" tidak ditemukan.</span>
        <button type="button" id="quick-add-customer" class="button primary compact">+ Tambah pelanggan baru</button>
      </div>
    `;
    $("quick-add-customer").addEventListener("click", () => {
      openCustomerModal({ prefillQuery: raw, onCreated: selectCustomer });
    });
  }

  box.classList.remove("hidden");
});

function updatePricePreview() {
  const pkgId = $("selected-package-id").value;
  const count = Math.max(0, Number($("item-count").value || 0));
  const pkg = packages.find((p) => p.id === pkgId);
  const unitPrice = pkg ? Number(pkg.price || 0) : 0;
  $("preview-unit-price").textContent = rupiah(unitPrice);
  $("preview-total-price").textContent = rupiah(Math.round(unitPrice * count));
  $("preview-first-status").textContent = pkg && pkg.ordered_statuses.length
    ? `Status awal: ${pkg.ordered_statuses[0]} → ${pkg.ordered_statuses.join(" → ")}`
    : "";
}

$("item-count").addEventListener("input", updatePricePreview);

$("package-picker-trigger").addEventListener("click", () => {
  const options = packages.map((pkg) => ({
    value: pkg.id,
    label: pkg.name,
    sublabel: pkg.is_flat
      ? `${rupiah(pkg.price)} · Flat`
      : `${rupiah(pkg.price)} · ${pkg.duration_value} ${pkg.duration_unit === "hours" ? "jam" : "hari"}`
  }));
  const ownerLabel = escapeHtml(formatOwnerLabel(ownerInfo));
  const waUrl = formatWaUrl(ownerInfo?.phone);
  const contactHtml = waUrl
    ? `<a class="wa-link" href="${escapeHtml(waUrl)}" target="_blank" rel="noopener noreferrer">${ownerLabel}</a>`
    : `<strong>${ownerLabel}</strong>`;
  const emptyHtml = `<p class="picker-empty">Paket laundry belum ada, hubungi ${contactHtml}</p>`;

  openOptionPicker({
    title: "Pilih paket laundry",
    options,
    selectedValue: $("selected-package-id").value,
    emptyHtml,
    onSelect: (value) => {
      const pkg = packages.find((p) => p.id === value);
      $("selected-package-id").value = pkg ? pkg.id : "";
      const trigger = $("package-picker-trigger");
      if (pkg) {
        trigger.textContent = `${pkg.name} (${rupiah(pkg.price)})`;
        trigger.classList.remove("placeholder");
      } else {
        trigger.textContent = "Pilih paket laundry";
        trigger.classList.add("placeholder");
      }
      updatePricePreview();
    }
  });
});

$("open-laundry-add").addEventListener("click", () => {
  $("laundry-add-error").textContent = "";
  $("laundry-form").reset();
  clearSelectedCustomer();
  $("selected-package-id").value = "";
  $("package-picker-trigger").textContent = "Pilih paket laundry";
  $("package-picker-trigger").classList.add("placeholder");
  $("item-count").value = 1;
  updatePricePreview();
  navigateTo("laundry-add");
});

$("laundry-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  $("laundry-add-error").textContent = "";
  const customerId = $("selected-customer-id").value;
  const packageId = $("selected-package-id").value;
  const itemCount = Number($("item-count").value);

  if (!customerId) return $("laundry-add-error").textContent = "Pilih atau tambah pelanggan terlebih dahulu.";
  if (!packageId) return $("laundry-add-error").textContent = "Pilih paket laundry terlebih dahulu.";
  if (!Number.isFinite(itemCount) || itemCount <= 0) return $("laundry-add-error").textContent = "Jumlah item/kg harus lebih dari 0.";

  const pkg = packages.find((p) => p.id === packageId);
  if (!pkg) return $("laundry-add-error").textContent = "Paket tidak ditemukan.";
  const firstStatus = pkg.ordered_statuses[0] || "Diterima";
  const roundedCount = Math.round(itemCount * 100) / 100;
  const totalPrice = Math.round(Number(pkg.price || 0) * roundedCount);

  const button = $("laundry-submit");
  setBusy(button, true, "Menyimpan...");
  try {
    const { error } = await supabaseClient.from("transactions").insert({
      owner_id: branch.owner_id,
      branch_id: branch.id,
      package_id: pkg.id,
      employee_id: null,
      customer_id: customerId,
      item_count: roundedCount,
      total_price: totalPrice,
      status: firstStatus
    });
    if (error) return $("laundry-add-error").textContent = error.message;
    await loadTransactions();
    navigateTo("laundry");
    showToast("Laundry masuk berhasil ditambahkan.");
  } finally {
    setBusy(button, false);
  }
});

// Transactions List & Filter
document.querySelectorAll("[data-tx-filter]").forEach((btn) => {
  btn.addEventListener("click", () => {
    txFilter = btn.dataset.txFilter;
    document.querySelectorAll("[data-tx-filter]").forEach((item) => item.classList.toggle("active", item === btn));
    renderTransactions();
  });
});

async function loadTransactions() {
  $("laundry-error").textContent = "";
  const { data, error } = await supabaseClient
    .from("transactions")
    .select("*, customers(name, phone), packages(id, name, code)")
    .eq("branch_id", branch.id)
    .order("created_at", { ascending: false });
  if (error) {
    $("laundry-error").textContent = error.message;
    return;
  }
  transactions = data || [];
  renderTransactions();
}

function getStatusProgress(tx) {
  const pkg = packages.find((p) => p.id === tx.package_id);
  const statuses = pkg?.ordered_statuses || [];
  const idx = statuses.indexOf(tx.status);
  const isLast = statuses.length > 0 ? idx === statuses.length - 1 : Boolean(tx.completed_at);
  const nextStatus = idx !== -1 && idx < statuses.length - 1 ? statuses[idx + 1] : null;
  return { statuses, idx, isLast, nextStatus };
}

function renderTransactions() {
  const todayIso = toIsoDate(new Date());
  const filtered = transactions.filter((tx) => {
    const { isLast } = getStatusProgress(tx);
    if (txFilter === "active") return !isLast;
    if (txFilter === "done") {
      if (!isLast) return false;
      const doneDate = new Date(tx.completed_at || tx.created_at);
      return !Number.isNaN(doneDate.getTime()) && toIsoDate(doneDate) === todayIso;
    }
    return true;
  });

  const emptyText = txFilter === "done"
    ? "Belum ada laundry selesai hari ini."
    : "Belum ada data laundry pada filter ini.";

  $("transaction-list").innerHTML = filtered.map((tx) => {
    const { isLast, nextStatus } = getStatusProgress(tx);
    const customerName = tx.customers?.name || "Pelanggan";
    const customerPhone = maskPhone(tx.customers?.phone);
    const packageName = tx.packages?.name || "-";
    const actionHtml = nextStatus
      ? `<button type="button" class="button primary compact" data-advance-tx="${tx.id}">→ ${escapeHtml(nextStatus)}</button>`
      : `<span class="hint">${isLast ? "Selesai" : "-"}</span>`;

    return `
      <tr>
        <td>
          <strong>${escapeHtml(customerName)}</strong>
          <span class="cell-sub">${escapeHtml(customerPhone)}</span>
        </td>
        <td>
          ${escapeHtml(packageName)}
          <span class="cell-sub">${new Date(tx.created_at).toLocaleString("id-ID", { dateStyle: "short", timeStyle: "short" })}</span>
        </td>
        <td>${tx.item_count}</td>
        <td>${rupiah(tx.total_price)}</td>
        <td><span class="status-badge ${isLast ? "done" : ""}">${escapeHtml(tx.status)}</span></td>
        <td>${actionHtml}</td>
      </tr>
    `;
  }).join("") || `<tr><td colspan="6" class="empty-cell">${emptyText}</td></tr>`;

  document.querySelectorAll("[data-advance-tx]").forEach((btn) => {
    btn.addEventListener("click", () => confirmAdvanceStatus(btn));
  });
}

async function confirmAdvanceStatus(button) {
  $("laundry-error").textContent = "";
  const tx = transactions.find((item) => item.id === button.dataset.advanceTx);
  if (!tx) return;
  const { statuses, nextStatus } = getStatusProgress(tx);
  if (!nextStatus) return;

  const customerName = tx.customers?.name || "pelanggan";
  const packageName = tx.packages?.name || "paket";
  const completedStatus = tx.status;
  const willFinish = statuses[statuses.length - 1] === nextStatus;

  const confirmed = await showConfirm({
    title: "Ubah status laundry?",
    message: `Ubah status laundry ${customerName} (${packageName}) dari "${completedStatus}" menjadi "${nextStatus}"?`,
    confirmText: `Ya, ${nextStatus}`,
    danger: false
  });
  if (!confirmed) return;

  if (!branchEmployees.length) {
    await loadBranchEmployees();
  }
  await loadBranchSchedules();

  const { hasShifts, activeShifts, workers } = getCurrentShiftWorkers();
  const workerOptions = workers.map((emp) => ({
    value: emp.id,
    label: emp.name,
    sublabel: emp.shiftLabel || ""
  }));

  const ownerLabel = escapeHtml(formatOwnerLabel(ownerInfo));
  const waUrl = formatWaUrl(ownerInfo?.phone);
  const contactHtml = waUrl
    ? `<a class="wa-link" href="${escapeHtml(waUrl)}" target="_blank" rel="noopener noreferrer">${ownerLabel}</a>`
    : `<strong>${ownerLabel}</strong>`;

  let emptyHtml = `<p class="picker-empty">Belum ada karyawan aktif pada cabang ini. Hubungi ${contactHtml}.</p>`;
  if (hasShifts && !activeShifts.length) {
    emptyHtml = `<p class="picker-empty">Saat ini di luar jam shift aktif. Hubungi ${contactHtml} untuk mengatur jadwal shift.</p>`;
  } else if (hasShifts && activeShifts.length && !workers.length) {
    const activeNames = activeShifts.map((s) => `${escapeHtml(s.name)} (${escapeHtml(s.start_time)}–${escapeHtml(s.end_time)})`).join(", ");
    emptyHtml = `<p class="picker-empty">Belum ada karyawan dijadwalkan pada shift <strong>${activeNames}</strong> hari ini. Hubungi ${contactHtml}.</p>`;
  }

  openOptionPicker({
    title: `Siapa yang mengerjakan "${completedStatus}"?`,
    options: workerOptions,
    selectedValue: "",
    emptyHtml,
    onSelect: async (workerId) => {
      const worker = branchEmployees.find((emp) => emp.id === workerId);
      const workerName = worker?.name || "Karyawan";

      button.disabled = true;
      try {
        const { error: logError } = await supabaseClient
          .from("transaction_status_logs")
          .insert({
            owner_id: branch.owner_id,
            branch_id: branch.id,
            transaction_id: tx.id,
            status_name: completedStatus,
            next_status: nextStatus,
            employee_id: workerId
          });
        if (logError) {
          $("laundry-error").textContent = logError.message;
          return;
        }

        const payload = { status: nextStatus };
        if (willFinish) payload.completed_at = new Date().toISOString();
        const { error } = await supabaseClient
          .from("transactions")
          .update(payload)
          .eq("id", tx.id)
          .eq("branch_id", branch.id);
        if (error) {
          $("laundry-error").textContent = error.message;
          return;
        }
        await loadTransactions();
        showToast(`Status diubah ke "${nextStatus}" (${completedStatus}: ${workerName}).`);
      } finally {
        if (document.body.contains(button)) button.disabled = false;
      }
    }
  });
}

init();
