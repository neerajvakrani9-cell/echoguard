const searchResult = document.querySelector("#search-result");
const categories = new Map();

async function request(path, body) {
  const response = await fetch(path, {
    signal: AbortSignal.timeout(15_000),
    ...(body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new Error(data?.message || "Community reporting is unavailable.");
  return data;
}

function renderSearch(data) {
  const count = document.createElement("p");
  count.textContent = data.total
    ? data.total + (data.total === 1 ? " visible report." : " visible reports.")
    : "No reports found. This does not establish that the number is safe.";
  searchResult.replaceChildren(count);
  if (data.categories.length) {
    const list = document.createElement("ul");
    for (const { category, count } of data.categories) {
      const entry = document.createElement("li");
      entry.textContent = (categories.get(category) ?? category) + ": " + count;
      list.append(entry);
    }
    const latest = document.createElement("p");
    latest.textContent = "Latest report: " + new Date(data.latest).toLocaleString();
    searchResult.append(list, latest);
  }
  searchResult.hidden = false;
  return count.textContent;
}

function wireForm(name, handler) {
  const form = document.querySelector("#" + name + "-form");
  const status = document.querySelector("#" + name + "-status");
  const phone = form.elements.phone;
  form.addEventListener("input", () => {
    phone.removeAttribute("aria-invalid");
    if (name === "search") {
      searchResult.hidden = true;
      searchResult.replaceChildren();
    }
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = new FormData(form);
    if (!/^\+[1-9][0-9 ().-]+$/.test(data.get("phone").trim())) {
      phone.setAttribute("aria-invalid", "true");
      status.textContent = "Enter an international phone number beginning with + and a country code.";
      status.dataset.error = "true";
      phone.focus();
      return;
    }
    if (name === "search") {
      searchResult.hidden = true;
      searchResult.replaceChildren();
    }
    const fields = [...form.elements];
    fields.forEach((field) => { field.disabled = true; });
    status.dataset.error = "false";
    status.textContent = "Working…";
    try {
      status.textContent = await handler(data);
      if (name !== "search") form.reset();
    } catch (error) {
      status.dataset.error = "true";
      status.textContent = error.name === "TimeoutError" ? "The request timed out. Try again." : error.message;
    } finally {
      fields.forEach((field) => { field.disabled = false; });
    }
  });
}

wireForm("search", async (data) => renderSearch(await request(
  "/api/community/search?" + new URLSearchParams({ phone: data.get("phone").trim() }),
)));
wireForm("report", async (data) => {
  const result = await request("/api/community/reports", {
    phone: data.get("phone").trim(),
    category: data.get("category"),
    description: data.get("description"),
    consent: data.has("consent"),
  });
  return result.duplicate ? "That report was already submitted today." : "Report submitted.";
});
wireForm("review", async (data) => {
  await request("/api/community/review", { phone: data.get("phone").trim(), reason: data.get("reason") });
  return "Review requested.";
});

try {
  const data = await request("/api/community/categories");
  const select = document.querySelector("#category");
  for (const { id, label } of data.categories) {
    categories.set(id, label);
    select.add(new Option(label, id));
  }
} catch {
  document.querySelector("#category-status").textContent = "Categories are unavailable. Reload before submitting a report.";
}
