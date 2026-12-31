const config = window.BESTLAUNDRY_EMPLOYEE_CONFIG;
const supabaseClient = window.supabase.createClient(config.SUPABASE_URL, config.SUPABASE_ANON_KEY);

let employee = null;
let ownerInfo = null;
let branch = null;
let branchEmployees = [];
let packages = [];
let customers = [];
let transactions = [];
let txFilter = "active";
let toastTimer = null;
let customerModalCallback = null;
let realtimeChannel = null;
let failedLoginAttempts = 0;
let lastFailedEmail = "";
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
const getTimeGreeting = () => {
  const hour = new Date().getHours();
  if (hour >= 4 && hour < 11) return "Selamat pagi";
  if (hour >= 11 && hour < 15) return "Selamat siang";
  if (hour >= 15 && hour < 18) return "Selamat sore";
  return "Selamat malam";
};
const maskPhone = (value) => {
  const digits = normalizePhone(value);
  if (!digits) return "-";
  if (digits.length <= 4) return digits;
  return `*****${digits.slice(-4)}`;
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
  }).join("") || (emptyHtml || `<p class="hint">Belum ada paket tersedia untuk cabang ini.</p>`);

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

async function init() {
  const { data: { session } } = await supabaseClient.auth.getSession();
  if (!session) return showLogin();
  await loadEmployeeSession(session.user);
}

async function loadEmployeeSession(user) {
  const { data, error } = await supabaseClient
    .from("employees")
    .select("*")
    .eq("auth_user_id", user.id)
    .maybeSingle();

  if (error) {
    await supabaseClient.auth.signOut();
    return showLogin(`Gagal memuat data akun: ${error.message}`);
  }
  if (!data) {
    await supabaseClient.auth.signOut();
    return showLogin("Akun ini belum terdaftar sebagai karyawan.");
  }
  if (!data.is_active) {
    await supabaseClient.auth.signOut();
    return showLogin("Akun Anda sedang dinonaktifkan oleh pemilik laundry. Hubungi pemilik untuk mengaktifkan kembali.");
  }

  employee = data;
  const [{ data: branchData }, { data: ownerData }] = await Promise.all([
    supabaseClient.from("branches").select("*").eq("id", employee.branch_id).maybeSingle(),
    supabaseClient.from("owners").select("first_name, last_name, phone, gender").eq("id", employee.owner_id).maybeSingle()
  ]);
  branch = branchData;
  ownerInfo = ownerData || null;

  $("employee-name-display").textContent = employee.name;
  $("employee-branch-display").textContent = branch?.name || "Cabang";
  $("topbar-branch").textContent = branch ? `Cabang ${branch.name}` : "Karyawan";

  $("loading").classList.add("hidden");
  $("login-screen").classList.add("hidden");
  $("app").classList.remove("hidden");

  await Promise.all([loadPackages(), loadCustomers(), loadBranchEmployees()]);
  await loadTransactions();
  setupEmployeeRealtime();
}

async function loadBranchEmployees() {
  const { data, error } = await supabaseClient
    .from("employees")
    .select("id, name, is_active")
    .eq("branch_id", employee.branch_id)
    .eq("is_active", true)
    .order("name");
  if (error) {
    branchEmployees = employee ? [{ id: employee.id, name: employee.name, is_active: true }] : [];
    return;
  }
  branchEmployees = (data && data.length) ? data : (employee ? [{ id: employee.id, name: employee.name, is_active: true }] : []);
}

function setupEmployeeRealtime() {
  if (!employee || realtimeChannel) return;
  const ownerFilter = `owner_id=eq.${employee.owner_id}`;
  realtimeChannel = supabaseClient
    .channel(`employee-realtime-${employee.branch_id}`)
    .on("postgres_changes", { event: "UPDATE", schema: "public", table: "employees", filter: `id=eq.${employee.id}` }, async (payload) => {
      if (payload.new && payload.new.is_active === false) {
        await supabaseClient.auth.signOut();
        showLogin("Akun Anda baru saja dinonaktifkan oleh pemilik laundry. Hubungi pemilik untuk mengaktifkan kembali.");
        return;
      }
      if (payload.new?.name) {
        employee.name = payload.new.name;
        $("employee-name-display").textContent = employee.name;
      }
      if (payload.new?.branch_id && payload.new.branch_id !== employee.branch_id) {
        location.reload();
      }
    })
    .on("postgres_changes", { event: "UPDATE", schema: "public", table: "branches", filter: `id=eq.${employee.branch_id}` }, (payload) => {
      if (payload.new) {
        branch = payload.new;
        $("employee-branch-display").textContent = branch.name || "Cabang";
        $("topbar-branch").textContent = branch.name ? `Cabang ${branch.name}` : "Karyawan";
      }
    })
    .on("postgres_changes", { event: "*", schema: "public", table: "packages", filter: `branch_id=eq.${employee.branch_id}` }, () => {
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
    .on("postgres_changes", { event: "*", schema: "public", table: "transactions", filter: `branch_id=eq.${employee.branch_id}` }, () => {
      scheduleRefresh("transactions", loadTransactions);
    })
    .on("postgres_changes", { event: "*", schema: "public", table: "employees", filter: `branch_id=eq.${employee.branch_id}` }, () => {
      scheduleRefresh("branch-employees", loadBranchEmployees);
    })
    .subscribe();
}

async function showForgotPasswordModal(email) {
  let contact = null;
  try {
    const { data, error } = await supabaseClient.rpc("get_owner_contact_for_employee_email", { p_email: email });
    if (!error && Array.isArray(data) && data.length) {
      contact = data[0];
    }
  } catch {
    contact = null;
  }

  const ownerInfoObj = contact
    ? { first_name: contact.owner_first_name, gender: contact.owner_gender, phone: contact.owner_phone }
    : null;
  const ownerLabel = formatOwnerLabel(ownerInfoObj);
  const employeeName = String(contact?.employee_name || "").trim() || email;
  const waBase = formatWaUrl(contact?.owner_phone);

  $("forgot-password-message").textContent = `Password salah sebanyak 3 kali, hubungi ${ownerLabel}.`;

  const contactLink = $("forgot-password-contact");
  if (waBase) {
    const greeting = getTimeGreeting();
    const message = `${greeting} ${ownerLabel}, mohon maaf mengganggu waktunya. Saya atas nama ${employeeName} lupa password akun saya untuk masuk ke aplikasi BestLaundry. Mohon bantuannya untuk mengirimkan atau mereset password saya. Terima kasih.`;
    contactLink.href = `${waBase}?text=${encodeURIComponent(message)}`;
    contactLink.classList.remove("hidden");
  } else {
    contactLink.href = "#";
    contactLink.classList.add("hidden");
  }

  $("forgot-password-modal").classList.remove("hidden");
}

function closeForgotPasswordModal() {
  $("forgot-password-modal").classList.add("hidden");
  $("login-password").value = "";
  $("login-password").focus();
}

$("forgot-password-retry").addEventListener("click", closeForgotPasswordModal);
$("forgot-password-contact").addEventListener("click", () => {
  $("forgot-password-modal").classList.add("hidden");
});
$("forgot-password-modal").addEventListener("click", (event) => {
  if (event.target === $("forgot-password-modal")) closeForgotPasswordModal();
});

$("login-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  $("login-error").textContent = "";
  const button = $("login-submit");
  const email = $("login-email").value.trim().toLowerCase();
  const password = $("login-password").value;

  if (email !== lastFailedEmail) {
    lastFailedEmail = email;
    failedLoginAttempts = 0;
  }

  setBusy(button, true, "Memeriksa...");
  try {
    const { data, error } = await supabaseClient.auth.signInWithPassword({ email, password });
    if (error || !data?.user) {
      const isInvalidCreds = error?.message === "Invalid login credentials";
      if (isInvalidCreds) {
        failedLoginAttempts += 1;
        if (failedLoginAttempts >= 3) {
          failedLoginAttempts = 0;
          $("login-error").textContent = "Password salah sebanyak 3 kali.";
          await showForgotPasswordModal(email);
          return;
        }
        $("login-error").textContent = `Email atau password salah. (Percobaan ${failedLoginAttempts}/3)`;
      } else {
        $("login-error").textContent = error?.message || "Gagal masuk. Periksa email dan password.";
      }
      return;
    }
    failedLoginAttempts = 0;
    lastFailedEmail = "";
    await loadEmployeeSession(data.user);
  } finally {
    setBusy(button, false);
  }
});

async function signOut() {
  const confirmed = await showConfirm({
    title: "Keluar dari akun?",
    message: "Anda perlu masuk kembali untuk mengelola laundry.",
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
    .eq("branch_id", employee.branch_id)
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
    .eq("owner_id", employee.owner_id)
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
      .insert({ owner_id: employee.owner_id, branch_id: employee.branch_id, name, phone })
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
    sublabel: `${rupiah(pkg.price)} · ${pkg.duration_value} ${pkg.duration_unit === "hours" ? "jam" : "hari"}`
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
      owner_id: employee.owner_id,
      branch_id: employee.branch_id,
      package_id: pkg.id,
      employee_id: employee.id,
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
    .eq("branch_id", employee.branch_id)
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
  const filtered = transactions.filter((tx) => {
    const { isLast } = getStatusProgress(tx);
    if (txFilter === "active") return !isLast;
    if (txFilter === "done") return isLast;
    return true;
  });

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
  }).join("") || `<tr><td colspan="6" class="empty-cell">Belum ada data laundry pada filter ini.</td></tr>`;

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
  const workerOptions = branchEmployees.map((emp) => ({
    value: emp.id,
    label: emp.name
  }));

  openOptionPicker({
    title: `Siapa yang mengerjakan "${completedStatus}"?`,
    options: workerOptions,
    selectedValue: employee?.id || "",
    emptyHtml: `<p class="picker-empty">Belum ada data karyawan aktif pada cabang ini.</p>`,
    onSelect: async (workerId) => {
      const worker = branchEmployees.find((emp) => emp.id === workerId);
      const workerName = worker?.name || employee?.name || "Karyawan";

      button.disabled = true;
      try {
        const { error: logError } = await supabaseClient
          .from("transaction_status_logs")
          .insert({
            owner_id: employee.owner_id,
            branch_id: employee.branch_id,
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
          .eq("branch_id", employee.branch_id);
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
