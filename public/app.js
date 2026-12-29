const $ = (s) => document.querySelector(s),
  modal = $("dialog");
const esc = (s) =>
  String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const icon = (i) => '<img alt="" src="/icons/' + i + '.svg">',
  money = (n) => (n / 100).toFixed(2),
  date = (t) =>
    new Date(t).toLocaleString([], {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
const button = (a, t, c = "") =>
  '<button class="' + c + '" data-go="' + a + '">' + t + "</button>";
const modes = {
  web: "Live price agent",
  manual: "Worker board",
  sum: "Totals agent",
  honest: "Sample · Honest worker",
  lazy: "Sample · Lazy worker",
};
const pages = {
  overview: "Overview",
  jobs: "My jobs",
  worker: "Worker board",
  activity: "Activity",
};
let state,
  filter = "All",
  search = "",
  draft,
  timeout;
const unit = () => state?.asset || "USDC";
const page = () =>
  Object.hasOwn(pages, location.hash.slice(1))
    ? location.hash.slice(1)
    : "overview";
const open = (j) => !["Paid", "Refunded"].includes(j.status);
function notify(t) {
  $("#toast").textContent = t;
  clearTimeout(timeout);
  timeout = setTimeout(() => ($("#toast").textContent = ""), 4500);
}
async function api(path = "", data) {
  const r = await fetch(
    "/api/batches" + path,
    data
      ? {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Ennoia": "dashboard",
          },
          body: JSON.stringify(data),
        }
      : {},
  );
  if (!r.ok)
    throw Error((await r.json().catch(() => ({}))).error || "Request failed");
  return r.json();
}
function show(html) {
  modal.innerHTML =
    '<div class="close">' +
    button("close", icon("x")) +
    "</div>" +
    html +
    '<p role="alert"></p>';
  if (!modal.open) modal.showModal();
  modal.scrollTop = 0;
}
const templates = [
  [
    "honest",
    "shopping-bag",
    "Compare prices",
    "20 sample stores · 5 hidden checks",
  ],
  [
    "sum",
    "calculator",
    "Add up line items",
    "Run your own numbers or use ours",
  ],
  [
    "category",
    "tags",
    "Classify support tickets",
    "Collect one category per ticket",
  ],
];
function list() {
  const worker = page() === "worker";
  const jobs = state.jobs.filter(
    (j) =>
      (!worker ||
        (j.mode === "manual" && ["Open", "Claimed"].includes(j.status))) &&
      (filter === "All" ||
        filter === j.status ||
        (filter === "Active" && open(j))) &&
      j.title.toLowerCase().includes(search.toLowerCase()),
  );
  $("#list").innerHTML =
    jobs
      .slice(0, page() === "overview" ? 4 : undefined)
      .map(
        (j) =>
          '<button class="job" data-go="detail:' +
          j.id +
          '"><i>' +
          icon(
            j.kind === "category"
              ? "tags"
              : j.mode === "sum"
                ? "calculator"
                : "layers",
          ) +
          "</i><div><b>" +
          esc(j.title) +
          "</b><small>" +
          j.rows.length +
          " rows · " +
          (worker ? "" : j.count + " checks · ") +
          modes[j.mode] +
          '</small></div><span class="pill ' +
          j.status +
          '">' +
          j.status +
          "</span><b>" +
          money(j.reward) +
          " " + unit() + "</b>" +
          icon("chevron-right") +
          "</button>",
      )
      .join("") ||
    '<p class="empty">' +
      (worker
        ? "No open jobs for workers. Post a custom job to the worker board."
        : "No matching jobs yet.") +
      "</p>";
}
function render() {
  const { jobs, available } = state,
    p = page(),
    overview = p === "overview";
  $("nav").innerHTML = Object.entries(pages)
    .filter(([k]) => !state.escrow || k !== "worker")
    .map(
      ([k, t]) =>
        '<a class="' +
        (k === p ? "active" : "") +
        '" href="#' +
        k +
        '">' +
        t +
        "</a>",
    )
    .join("");
  $("#hero").hidden = !overview;
  $("#examples").hidden = !!state.escrow;
  const total = (f) => jobs.filter(f).reduce((n, j) => n + j.reward, 0);
  $("#stats").hidden = !overview;
  $("#stats").innerHTML = [
    ["wallet", state.escrow ? "Posting allowance" : "Available budget", money(available), unit()],
    ["lock-keyhole", "In escrow", money(total(open)), unit()],
    [
      "circle-check",
      "Paid to workers",
      money(total((j) => j.status === "Paid")),
      unit(),
    ],
    ["layers", "Active jobs", jobs.filter(open).length, ""],
  ]
    .map(
      ([i, t, n, u]) =>
        "<article><small>" +
        icon(i) +
        t +
        "</small><strong>" +
        n +
        " <em>" +
        u +
        "</em></strong></article>",
    )
    .join("");
  const header = (title, side = "") =>
    '<div class="section"><h2>' + title + "</h2>" + side + "</div>";
  const create = button("create", icon("plus") + " New job", "primary");
  const cards =
    '<div class="templates">' +
    (state.escrow ? [["web", "search", "Check product prices", "Use real store links and hidden checks"]] : templates)
      .map(([a, i, t, d]) =>
        button(
          a,
          "<i>" +
            icon(i) +
            "</i>" +
            icon("arrow-up-right") +
            "<b>" +
            t +
            "</b><small>" +
            d +
            "</small>",
        ),
      )
      .join("") +
    "</div>";
  if (p === "activity") {
    $("#content").innerHTML =
      header("Activity") +
      (jobs
        .flatMap((j) => j.log.map((l) => ({ ...l, j })))
        .sort((a, b) => b.at - a.at)
        .map((l) =>
          button(
            "detail:" + l.j.id,
            "<i>" +
              icon("activity") +
              "</i><div><b>" +
              esc(l.text) +
              "</b><small>" +
              esc(l.j.title) +
              "</small></div><small>" +
              date(l.at) +
              "</small>",
            "job",
          ),
        )
        .join("") || '<p class="empty">Job events will appear here.</p>');
    return;
  }
  if (overview && !jobs.length) {
    $("#content").innerHTML = header("Start with a template", create) + cards;
    return;
  }
  const old = $("#search") === document.activeElement;
  $("#content").innerHTML =
    header(
      overview ? "Recent jobs" : pages[p],
      overview ? '<a href="#jobs">View all ↗</a>' : create,
    ) +
    (overview
      ? ""
      : '<div class="tools"><input id="search" placeholder="Search jobs" aria-label="Search jobs" value="' +
        esc(search) +
        '"><select aria-label="Filter status" id="filter">' +
        (p === "worker"
          ? ["All", "Open", "Claimed"]
          : ["All", "Active", "Paid", "Refunded"]
        )
          .map(
            (x) =>
              "<option " +
              (filter === x ? "selected" : "") +
              ">" +
              x +
              "</option>",
          )
          .join("") +
        "</select></div>") +
    '<div id="list"></div>' +
    (overview ? header("Templates") + cards : "");
  list();
  if (!overview) {
    $("#search").oninput = (e) => {
      search = e.target.value;
      list();
    };
    $("#filter").onchange = (e) => {
      filter = e.target.value;
      list();
    };
    if (old) $("#search").focus();
  }
}
function composer(mode) {
  const sample = ["honest", "lazy"].includes(mode),
    sum = mode === "sum",
    cat = mode === "category";
  draft = {
    mode: sample || sum ? mode : cat ? "manual" : "web",
    query: "",
    title: sample
      ? "Find the PS5 price in USD at each store"
      : sum
        ? "Add the numbers on each line"
        : cat
          ? "Classify each ticket as Billing or Technical"
          : $("#start input").value || "Compare listed prices across stores",
    rows: sample
      ? state.shops.join("\n")
      : sum
        ? "23, 10, 7\n9, 17\n8, 14, 30\n15, 22"
        : cat
          ? "My invoice is missing\nThe app crashes on startup\nI was billed twice"
          : "",
    kind: cat ? "category" : "number",
    reward: "1.00",
    known: sample
      ? { 0: "420.99", 4: "488.99", 8: "473.99", 12: "458.99", 16: "443.99" }
      : sum
        ? { 0: "40" }
        : cat
          ? { 0: "Billing" }
          : {},
  };
  edit();
}
function edit() {
  const fixed = ["honest", "lazy"].includes(draft.mode);
  show(
    "<small>STEP 1 / 2</small><h2>" +
      (fixed ? "Sample job" : "New job") +
      '</h2><form id="edit"><label>What do you need?<textarea required maxlength="300" id="title" ' +
      (fixed ? "readonly" : "") +
      ' placeholder="Find the price of a PS5 at each store in USD">' +
      esc(draft.title) +
      '</textarea></label><label id="product">Product or model <small>For store searches. Leave blank for different products on direct links.</small><input maxlength="120" id="query" placeholder="e.g. Sony WH-1000XM5" value="' +
      esc(draft.query || "") +
      '"></label><label><span id="rowlabel">Paste your rows</span><textarea required id="rows" ' +
      (fixed ? "readonly" : "") +
      ' placeholder="One store, ticket or task per line">' +
      esc(draft.rows) +
      '</textarea></label><small>2–200 rows · One answer per line</small><div class="tools"><label>Answer type<select id="kind">' +
      (fixed || draft.mode === "sum"
        ? '<option value="number">Number</option>'
        : '<option value="number">Number</option><option value="category">Category</option>') +
      '</select></label><label>Reward (' + unit() + ')<input type="number" step=".01" min=".02" required id="reward" value="' +
      esc(draft.reward) +
      '"></label></div><label>Worker<select id="mode">' +
      Object.entries(modes)
        .filter(([k]) =>
          state?.escrow ? k === "web" : fixed
            ? ["honest", "lazy"].includes(k)
            : ["web", "manual", "sum"].includes(k),
        )
        .map(([k, t]) => '<option value="' + k + '">' + t + "</option>")
        .join("") +
      '</select></label><p id="hint"></p><button class="primary">Set hidden checks ' +
      icon("arrow-right") +
      "</button></form>",
  );
  $("#kind").value = draft.kind;
  $("#mode").value = draft.mode;
  $("#edit").prepend($("#mode").parentElement);
  const hint = () => {
    const web = $("#mode").value === "web";
    $("#product").hidden = !web;
    $("#kind").disabled = web;
    if (web) $("#kind").value = "number";
    $("#rowlabel").textContent = web
      ? "Store or product URLs"
      : "Paste your rows";
    $("#rows").placeholder = web
      ? "https://store.com/product/…\nhttps://another-store.com/product/…"
      : "One item per line";
    $("#hint").textContent = {
      web: "The agent reads public pages in each store’s currency. Use direct product links for best results. Blocked or ambiguous pages return your reward.",
      manual:
        "A worker can claim this job and enter answers on the local worker board.",
      sum: "Automatically adds comma-separated whole numbers on each line.",
      honest: "Uses sample prices and a simulated 0.01 USDC data purchase.",
      lazy: "Guesses every price without buying data. Failed checks trigger a refund.",
    }[$("#mode").value];
  };
  $("#mode").onchange = hint;
  hint();
  $("#edit").onsubmit = (e) => {
    e.preventDefault();
    const rows = $("#rows")
      .value.trim()
      .split(/\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (rows.length < 2 || rows.length > 200)
      return error("Paste between 2 and 200 rows.");
    if ($("#mode").value === "web") {
      for (const [i, r] of rows.entries()) {
        if (!/^https?:\/\//i.test(r) || !URL.canParse(r))
          return error("Row " + (i + 1) + " needs a full website link.");
        if (
          new URL(r).pathname === "/" &&
          !$("#query").value.trim() &&
          !new URL(r).search
        )
          return error("Enter the product name for store searches.");
      }
    }
    if (rows.join("\n") !== draft.rows || draft.kind !== $("#kind").value)
      draft.known = {};
    Object.assign(draft, {
      title: $("#title").value,
      query: $("#query").value.trim(),
      rows: rows.join("\n"),
      kind: $("#kind").value,
      mode: $("#mode").value,
      reward: $("#reward").value,
    });
    checks();
  };
}
function error(msg) {
  $("[role=alert]").textContent = msg;
  modal.scrollTop = modal.scrollHeight;
}
function checks() {
  const rows = draft.rows.split("\n");
  show(
    '<small>STEP 2 / 2</small><h2>Hidden checks</h2><p>Mark rows you know and enter their answers. Workers see every row without the marks. Every check must match for automatic payment.</p><form id="checks"><div class="scroll">' +
      rows
        .map(
          (r, i) =>
            '<div class="check"><label><input type="checkbox" data-i="' +
            i +
            '" ' +
            (i in draft.known ? "checked" : "") +
            ">" +
            esc(r) +
            '</label><input aria-label="Expected answer ' +
            (i + 1) +
            '" placeholder="Answer" ' +
            (i in draft.known ? "required" : "hidden") +
            ' value="' +
            esc(draft.known[i] || "") +
            '"></div>',
        )
        .join("") +
      '</div><p id="count"></p><div class="tools">' +
      button("back", "Back") +
      '<button class="primary">Post job · ' +
      esc(draft.reward) +
      " " + unit() + "</button></div></form>",
  );
  const update = () => {
    if (draft.mode === "web")
      $("#checks").previousElementSibling.textContent =
        "Mark at least one known price and leave one unknown. Use the listed currency and enter numbers only, such as 1299.99. Every marked price must match.";
    $("#count").textContent =
      rows.length +
      " rows · " +
      modal.querySelectorAll(":checked").length +
      " hidden checks · Simulated escrow";
  };
  update();
  $("#checks").onchange = (e) => {
    if (e.target.type === "checkbox") {
      const a = e.target.parentNode.nextElementSibling;
      a.hidden = !e.target.checked;
      a.required = e.target.checked;
      update();
    }
  };
  $("#checks").onsubmit = async (e) => {
    e.preventDefault();
    const checks = [...modal.querySelectorAll(":checked")].map((c) => ({
      index: +c.dataset.i,
      value: c.parentNode.nextElementSibling.value,
    }));
    await post("", { ...draft, known: undefined, rows, checks }, e.submitter);
  };
}
async function post(path, data, btn) {
  btn.disabled = true;
  try {
    const j = await api(path, data);
    modal.close();
    $("#start input").value = "";
    location.hash = "jobs";
    filter = "All";
    search = "";
    await refresh();
    detail(j.id);
  } catch (e) {
    error(e.message);
  } finally {
    btn.disabled = false;
  }
}
let selected;
function detail(id) {
  const j = state.jobs.find((x) => x.id === id);
  if (!j) return;
  selected = id;
  const manual = j.mode === "manual",
    worker = page() === "worker";
  show(
    "<small>" +
      modes[j.mode] +
      " · " +
      j.status +
      "</small><h2>" +
      esc(j.title) +
      "</h2><p>" +
      money(j.reward) +
      " " + unit() + " · " +
      j.rows.length +
      " rows · " +
      j.kind +
      (worker ? "" : " · " + j.count + (j.count === 1 ? " check" : " checks")) +
      "</p>" +
      j.log
        .map(
          (l) =>
            '<div class="event"><small>' +
            date(l.at) +
            "</small>" +
            esc(l.text) +
            "</div>",
        )
        .join("") +
      (j.mode === "web" && j.status === "Claimed"
        ? '<p id="progress">Reading pages · ' +
          (j.progress || 0) +
          " / " +
          j.rows.length +
          "</p>"
        : "") +
      (j.errors ? button("fix", "Edit links and retry", "primary") : "") +
      (j.answers
        ? "<h3>Delivered answers</h3>" + button("export", "Download CSV")
        : "") +
      '<div class="scroll">' +
      j.rows
        .map((r, i) =>
          j.evidence?.[i]
            ? priceRow(j.evidence[i], j.answers[i])
            : '<div class="check">' +
              esc(r) +
              "<b>" +
              esc(j.errors?.[i] || j.answers?.[i] || "") +
              "</b></div>",
        )
        .join("") +
      "</div>" +
      (worker && manual && j.status === "Claimed"
        ? '<label>Answers in row order<textarea id="answers" placeholder="One ' +
          j.kind +
          ' per line"></textarea></label>' +
          button("submit", "Lock answers", "primary")
        : worker && manual && j.status === "Open"
          ? button("claim", "Claim job", "primary")
          : !worker && j.status === "Open"
            ? button("cancel", "Cancel job")
            : "") +
      (!worker && manual && ["Open", "Claimed"].includes(j.status)
        ? button("board", "Go to worker board", "primary")
        : ""),
  );
}
function priceRow(p, amount) {
  if (!amount.includes(".")) amount += ".00";
  else if (amount.split(".")[1].length === 1) amount += "0";
  p = {
    ...p,
    availability: p.availability.replace(/([a-z])([A-Z])/g, "$1 $2"),
  };
  return (
    '<div class="check quote"><div><a target="_blank" rel="noopener noreferrer" href="' +
    esc(p.url) +
    '">' +
    esc(p.name) +
    " ↗</a><small>" +
    esc(new URL(p.url).hostname) +
    " · " +
    date(p.time) +
    "</small><small>" +
    esc(p.source) +
    " · " +
    esc(p.availability || "Stock unknown") +
    "</small></div><b>" +
    esc(p.currency) +
    " " +
    esc(amount) +
    "</b></div>"
  );
}
modal.onclose = () => {
  if (!modal.open) selected = null;
};
document.onclick = (e) => {
  const b = e.target.closest("[data-go]");
  if (!b) return;
  e.preventDefault();
  const [a, id] = b.dataset.go.split(":");
  if (a === "close") modal.close();
  else if (a === "fix") {
    const j = state.jobs.find((j) => j.id === selected);
    draft = {
      mode: "web",
      title: j.title,
      query: j.query,
      rows: j.rows.join("\n"),
      kind: "number",
      reward: money(j.reward),
      known: {},
    };
    selected = null;
    edit();
  } else if (a === "account")
    show(
      state?.escrow ? "<h2>Job workspace</h2><p>Rewards are held by the escrow contract. Enter public product links and known checks to create a price job. The price agent reads the pages and submits its answers.</p>" : "<h2>Local workspace</h2><p>Payments are simulated. Your 10 USDC limit covers all jobs posted in the last 24 hours, including refunds.</p><p>Custom jobs stay on this computer. Use the worker board to claim and submit them. After submission, checks run automatically. If checks are never revealed within 30 seconds, the worker is paid.</p>",
    );
  else if (a === "back") {
    draft.known = Object.fromEntries(
      [...modal.querySelectorAll(":checked")].map((c) => [
        c.dataset.i,
        c.parentNode.nextElementSibling.value,
      ]),
    );
    edit();
  } else if (a === "detail") detail(id);
  else if (a === "board") {
    modal.close();
    location.hash = "worker";
  } else if (["claim", "cancel", "submit"].includes(a)) {
    const job = selected;
    api(
      "/" + job + "/" + a,
      a === "submit" ? { answers: $("#answers").value.trim().split(/\n/) } : {},
    )
      .then(async () => {
        await refresh();
        detail(job);
      })
      .catch((e) => error(e.message));
  } else if (a === "export") {
    const j = state.jobs.find((x) => x.id === selected),
      link = document.createElement("a");
    const cell = (x) =>
      '"' + (/^[=+@-]/.test(x) ? "'" : "") + x.replaceAll('"', '""') + '"';
    link.href = URL.createObjectURL(
      new Blob(
        [
          (j.evidence
            ? [
                "Row,Answer,Currency,Product,Source,Availability,Retrieved UTC",
                ...j.evidence.map((p, i) =>
                  [
                    j.rows[i],
                    j.answers[i],
                    p.currency,
                    p.name,
                    p.url,
                    p.availability,
                    new Date(p.time).toISOString(),
                  ]
                    .map(cell)
                    .join(","),
                ),
              ]
            : [
                "Row,Answer",
                ...j.rows.map((r, i) => cell(r) + "," + cell(j.answers[i])),
              ]
          ).join("\r\n"),
        ],
        { type: "text/csv" },
      ),
    );
    link.download = "ennoia-" + j.id + ".csv";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  } else {
    selected = null;
    composer(a);
  }
};
const comparison = $("#comparison");
let comparisonData,
  localOnly = false,
  storeFilter = "",
  chosen = new Set();
function compareView() {
  const {
    results,
    query,
    country,
    location: place,
    checked,
    unavailable,
    currency,
    nearby = [],
  } = comparisonData;
  const local = results.filter((o) => o.area);
  const stores = [...new Set(results.map((o) => o.store))];
  const visible = results.filter(
    (o) => (!localOnly || o.area) && (!storeFilter || o.store === storeFilter),
  );
  const money = new Intl.NumberFormat("en", {
    style: "currency",
    currency,
    maximumFractionDigits: 2,
  });
  comparison.innerHTML =
    '<div class="section"><h2>' +
    esc(query) +
    " · " +
    esc(place) +
    '</h2><button id="dismiss">Close</button></div>' +
    "<p>" +
    results.length +
    " listings across " +
    stores.length +
    " sources · " +
    local.length +
    " local matches</p>" +
    "<p>" +
    esc(country) +
    " online offers may vary in size, condition and model. Confirm stock and delivery with the seller.</p>" +
    '<div class="tools"><select id="source" aria-label="Store"><option value="">All sources</option>' +
    stores
      .map(
        (s) =>
          "<option " +
          (s === storeFilter ? "selected" : "") +
          ">" +
          esc(s) +
          "</option>",
      )
      .join("") +
    '</select><button id="near" ' +
    (!local.length ? "disabled" : "") +
    ">" +
    (localOnly ? "Show all" : "Local only") +
    '</button><button id="csv">Export CSV</button></div>' +
    '<div id="offers">' +
    (visible
      .map(
        (o) =>
          '<article class="offer"><input type="checkbox" aria-label="Select ' +
          esc(o.name) +
          ' for checks" value="' +
          results.indexOf(o) +
          '" ' +
          (chosen.has(o.url) ? "checked" : "") +
          "><div><small>" +
          esc(o.store) +
          " · " +
          esc(o.area || "Online") +
          " · " +
          date(o.time) +
          '</small><a href="' +
          esc(o.url) +
          '" target="_blank" rel="noopener noreferrer">' +
          esc(o.name) +
          " ↗</a></div><b>" +
          money.format(o.price) +
          "</b></article>",
      )
      .join("") ||
      '<p class="empty">' +
        (results.length
          ? "No matches for these filters."
          : "No matching listings found. Try a shorter model name or a larger nearby city.") +
        "</p>") +
    "</div>" +
    (nearby.length
      ? '<section class="nearby-stores"><h3>Stores near ' + esc(place) + '</h3><p>These stores are nearby. Product availability and prices have not been confirmed.</p><div class="nearby-list">' + nearby.map((store) => '<article><b>' + esc(store.name) + '</b><small>' + esc(store.distanceKm) + ' km away' + (store.address ? ' · ' + esc(store.address) : '') + '</small>' + (store.website ? '<a href="' + esc(store.website) + '" target="_blank" rel="noopener noreferrer">Store website ↗</a>' : '') + '</article>').join('') + '</div><small>Store locations: <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap contributors</a></small></section>'
      : '') +
    '<div class="section"><small>Select two or more listings for optional hidden checks.</small><button class="primary" id="verify">Check prices</button></div>' +
    "<small>" +
    esc(
      checked.length
        ? "Searched " + checked.join(", ")
        : "No catalogs responded",
    ) +
    esc(
      unavailable.length
        ? " · Unavailable here: " + unavailable.join(", ")
        : "",
    ) +
    "</small>";
  $("#near").onclick = () => {
    localOnly = !localOnly;
    storeFilter = "";
    compareView();
  };
  $("#source").onchange = (e) => {
    storeFilter = e.target.value;
    localOnly = false;
    compareView();
  };
  $("#dismiss").onclick = () => {
    comparison.hidden = true;
    comparisonData = null;
  };
  const update = () => {
    $("#verify").disabled = chosen.size < 2;
    $("#verify").textContent = "Check prices (" + chosen.size + ")";
  };
  $("#offers").onchange = (e) => {
    const u = results[+e.target.value].url;
    if (e.target.checked) chosen.add(u);
    else chosen.delete(u);
    update();
  };
  update();
  $("#verify").onclick = () => {
    selected = null;
    draft = {
      mode: "web",
      title: query + " prices in " + place,
      query: "",
      rows: [...chosen].join("\n"),
      kind: "number",
      reward: "1.00",
      known: {},
    };
    checks();
  };
  $("#csv").disabled = !visible.length;
  $("#csv").onclick = () => {
    const a = document.createElement("a"),
      cell = (x) =>
        '"' +
        String(x)
          .replace(/^[\s]*[=+@-]/, "'$&")
          .replaceAll('"', '""') +
        '"';
    a.href = URL.createObjectURL(
      new Blob(
        [
          [
            "Product,Store,Area,Currency,Price,URL,Checked UTC",
            ...visible.map((o) =>
              [
                o.name,
                o.store,
                o.area || country,
                currency,
                o.price,
                o.url,
                new Date(o.time).toISOString(),
              ]
                .map(cell)
                .join(","),
            ),
          ].join("\r\n"),
        ],
        { type: "text/csv" },
      ),
    );
    a.download = "ennoia-prices.csv";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
}
$("#start").onsubmit = async (e) => {
  e.preventDefault();
  const btn = $("#start button"),
    product = $("#productSearch").value.trim(),
    location = $("#place").value.trim();
  btn.disabled = true;
  comparison.hidden = false;
  comparison.innerHTML =
    '<p class="empty">Searching stores for ' +
    esc(product) +
    " in " +
    esc(location) +
    "…</p>";
  comparison.scrollIntoView({ block: "nearest", behavior: "smooth" });
  try {
    comparisonData = await api("/discover", { product, location });
    chosen.clear();
    storeFilter = "";
    localOnly = false;
    compareView();
  } catch (e) {
    comparison.innerHTML = '<p class="empty">' + esc(e.message) + "</p>";
  } finally {
    btn.disabled = false;
  }
};
window.onhashchange = () => {
  comparison.hidden = page() !== "overview" || !comparisonData;
  filter = "All";
  search = "";
  if (state) render();
};
async function refresh() {
  try {
    const next = await api();
    $("#connection").textContent = next.escrow ? "Batch escrow connected" : "Simulated payments";
    if (JSON.stringify(next) !== JSON.stringify(state)) {
      const changed =
        selected &&
        state?.jobs.find((j) => j.id === selected)?.status !==
          next.jobs.find((j) => j.id === selected)?.status;
      state = next;
      const job = state.jobs.find((j) => j.id === selected);
      if (job && $("#progress"))
        $("#progress").textContent =
          "Reading pages · " + (job.progress || 0) + " / " + job.rows.length;
      render();
      if (changed && modal.open) detail(selected);
    }
  } catch {
    $("#connection").textContent = "Offline";
  }
}
refresh();
setInterval(refresh, 1200);
