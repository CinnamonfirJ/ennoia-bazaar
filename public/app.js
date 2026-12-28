const $ = (s) => document.querySelector(s),
  money = (n) => (n / 100).toFixed(2),
  safe = (s) =>
    String(s)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
const modal = $("dialog");
let state, key;
$("#rings").innerHTML = Array.from(
  { length: 24 },
  (_, i) =>
    '<ellipse cx="145" cy="95" rx="116" ry="42" fill="none" stroke="#b7f77b" stroke-width=".8" transform="rotate(' +
    (-75 + i * 4) +
    ' 145 95)"/>',
).join("");
function openForm() {
  key = crypto.randomUUID();
  $("#error").textContent = "";
  modal.showModal();
}
$("#new").onclick = openForm;
$("#close").onclick = () => modal.close();
async function send(path, data = {}) {
  const res = await fetch("/api/intents" + path, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Ennoia": "dashboard" },
    body: JSON.stringify(data),
  });
  const body = await res.json();
  if (!res.ok) throw Error(body.error);
}
$("form").onsubmit = async (e) => {
  e.preventDefault();
  const button = e.submitter;
  button.disabled = true;
  try {
    await send("", {
      id: key,
      symbol: $("#asset").value,
      reward: $("#amount").value,
    });
    modal.close();
  } catch (err) {
    $("#error").textContent = err.message;
  } finally {
    button.disabled = false;
    refresh();
  }
};
function link(hash, title) {
  return /^[a-f0-9]{64}$/.test(hash)
    ? ' <a target="_blank" rel="noopener" href="https://stellar.expert/explorer/testnet/tx/' +
        hash +
        '">' +
        title +
        " ↗</a>"
    : "";
}
const active = (j) => !["completed", "cancelled"].includes(j.stage);
function render() {
  const { jobs, events, held, spent, released, fees, network } = state;
  $("#network").textContent = network;
  $("#note").textContent =
    network === "Local simulation"
      ? "All balances and payments are simulated."
      : "Payments use testnet USDC.";
  for (const [name, value] of Object.entries({
    budget: 1000 - spent,
    held,
    released,
  }))
    $("#" + name).innerHTML = money(value) + " <span>USDC</span>";
  $("progress").value = 1000 - spent;
  $("#active").textContent = jobs.filter(active).length + " active intents";
  $("#fees").textContent = money(fees) + " USDC in data fees";
  const filter = $("#filter").value;
  const list = jobs.filter(
    (j) =>
      filter === "All statuses" ||
      (filter === "Active" ? active(j) : filter.toLowerCase() === j.stage),
  );
  $("#jobs").innerHTML =
    list
      .map(
        (j) =>
          '<div class="job"><div class="row"><b>' +
          safe(j.symbol) +
          ' / USD quote</b><span class="' +
          safe(j.stage) +
          '">' +
          safe(j.stage) +
          '</span></div><div class="row"><p><code>#' +
          safe(j.id.slice(0, 8)) +
          "</code> · " +
          money(j.reward) +
          " USDC" +
          (j.quote ? " · $" + safe(j.quote.usd) : "") +
          link(j.receipts.data, "Data") +
          link(j.receipts.release, "Release") +
          "</p>" +
          (j.stage === "open"
            ? '<button data-action="cancel" data-id="' +
              safe(j.id) +
              '">Cancel</button>'
            : "") +
          "</div>" +
          (j.error
            ? '<p class="error">' +
              safe(j.error) +
              '</p><button data-action="retry" data-id="' +
              safe(j.id) +
              '">Retry step</button>'
            : "") +
          "</div>",
      )
      .join("") ||
    '<div class="empty"><b>' +
      (jobs.length ? "No matching intents" : "Request your first quote") +
      '</b><p>Fund a reward and watch the agents settle it.</p><button data-action="new">Create intent</button></div>';
  $("#events").innerHTML =
    events
      .map(
        (e) =>
          '<div class="event"><time>' +
          new Date(e.at).toLocaleTimeString() +
          "</time><b>" +
          safe(e.actor) +
          "</b><p>" +
          safe(e.message) +
          link(e.receipt, "View") +
          "</p><code>#" +
          safe(e.job.slice(0, 8)) +
          "</code></div>",
      )
      .join("") || "<p>Waiting for a request…</p>";
}
$("#jobs").onclick = async (e) => {
  const { action, id } = e.target.dataset;
  if (action === "new") return openForm();
  if (action) {
    try {
      await send("/" + id + "/" + action);
    } catch (e) {
      alert(e.message);
    }
    refresh();
  }
};
$("#filter").onchange = render;
async function refresh() {
  try {
    const next = await (await fetch("/api/state")).json();
    if (JSON.stringify(state) !== JSON.stringify(next)) {
      state = next;
      render();
    }
    $("#sync").textContent = "● LIVE";
  } catch {
    $("#sync").textContent = "OFFLINE";
  }
}
refresh();
setInterval(refresh, 1200);
