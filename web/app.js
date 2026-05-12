const state = {
  dataset: null,
  items: [],
  countries: [],
  regions: [],
  filters: {
    search: "",
    country: "all",
    region: "all",
    maxRank: 500,
    sortBy: "worldRank"
  }
};

const els = {
  meta: document.querySelector("#meta"),
  search: document.querySelector("#search"),
  country: document.querySelector("#country"),
  region: document.querySelector("#region"),
  maxRank: document.querySelector("#maxRank"),
  maxRankValue: document.querySelector("#maxRankValue"),
  sortBy: document.querySelector("#sortBy"),
  count: document.querySelector("#count"),
  list: document.querySelector("#list"),
  reset: document.querySelector("#reset")
};

function numOrHuge(value) {
  return Number.isFinite(value) ? value : Number.MAX_SAFE_INTEGER;
}

function toOption(value, label) {
  const option = document.createElement("option");
  option.value = value;
  option.textContent = label;
  return option;
}

function renderCountryOptions() {
  els.country.innerHTML = "";
  els.country.appendChild(toOption("all", "All countries"));

  for (const country of state.countries) {
    els.country.appendChild(toOption(country, country));
  }
}

function renderRegionOptions() {
  els.region.innerHTML = "";
  els.region.appendChild(toOption("all", "All regions"));

  for (const region of state.regions) {
    els.region.appendChild(toOption(region, region));
  }
}

function updateRegionList() {
  const country = state.filters.country;
  const source = country === "all"
    ? state.items
    : state.items.filter((item) => item.country === country);

  state.regions = [...new Set(source.map((item) => item.region).filter(Boolean))].sort();

  const previous = state.filters.region;
  if (previous !== "all" && !state.regions.includes(previous)) {
    state.filters.region = "all";
  }

  renderRegionOptions();
  els.region.value = state.filters.region;
}

function activeItems() {
  const query = state.filters.search.toLowerCase();

  const filtered = state.items.filter((item) => {
    if (state.filters.country !== "all" && item.country !== state.filters.country) {
      return false;
    }

    if (state.filters.region !== "all" && item.region !== state.filters.region) {
      return false;
    }

    if ((item.worldRank ?? Number.MAX_SAFE_INTEGER) > state.filters.maxRank) {
      return false;
    }

    if (!query) {
      return true;
    }

    const detailText = Object.values(item.details || {}).join(" ").toLowerCase();
    return (
      item.name.toLowerCase().includes(query) ||
      item.country.toLowerCase().includes(query) ||
      item.region.toLowerCase().includes(query) ||
      detailText.includes(query)
    );
  });

  if (state.filters.sortBy === "name") {
    filtered.sort((a, b) => a.name.localeCompare(b.name));
  } else if (state.filters.sortBy === "countryRank") {
    filtered.sort((a, b) => numOrHuge(a.countryRank) - numOrHuge(b.countryRank));
  } else {
    filtered.sort((a, b) => numOrHuge(a.worldRank) - numOrHuge(b.worldRank));
  }

  return filtered;
}

function cardHtml(item) {
  const tags = [
    item.worldRank ? `World #${item.worldRank}` : null,
    item.countryRank ? `${item.country} #${item.countryRank}` : null,
    item.region || null,
    item.city || null
  ].filter(Boolean);

  return `
    <article class="card">
      <h3>${item.name}</h3>
      <p class="small">${item.country}</p>
      <div class="tags">
        ${tags.map((tag) => `<span class="tag">${tag}</span>`).join("")}
      </div>
      <p class="small">
        <a href="${item.universityUrl}" target="_blank" rel="noreferrer">Open EduRank profile</a>
      </p>
    </article>
  `;
}

function render() {
  const items = activeItems();
  els.count.textContent = `${items.length.toLocaleString()} colleges`;

  if (!items.length) {
    els.list.innerHTML = "<p>No matches. Try a wider rank range or remove filters.</p>";
    return;
  }

  els.list.innerHTML = items.slice(0, 500).map(cardHtml).join("");
}

function setMeta() {
  const stats = state.dataset.stats;
  const date = new Date(state.dataset.fetchedAt).toLocaleString();
  els.meta.textContent = `${stats.universitiesImported.toLocaleString()} colleges from ${stats.countriesImported} countries. Last sync: ${date}.`;
}

function wireEvents() {
  els.search.addEventListener("input", () => {
    state.filters.search = els.search.value.trim();
    render();
  });

  els.country.addEventListener("change", () => {
    state.filters.country = els.country.value;
    updateRegionList();
    render();
  });

  els.region.addEventListener("change", () => {
    state.filters.region = els.region.value;
    render();
  });

  els.maxRank.addEventListener("input", () => {
    state.filters.maxRank = Number(els.maxRank.value);
    els.maxRankValue.textContent = String(state.filters.maxRank);
    render();
  });

  els.sortBy.addEventListener("change", () => {
    state.filters.sortBy = els.sortBy.value;
    render();
  });

  els.reset.addEventListener("click", () => {
    state.filters = {
      search: "",
      country: "all",
      region: "all",
      maxRank: 500,
      sortBy: "worldRank"
    };

    els.search.value = "";
    els.country.value = "all";
    updateRegionList();
    els.maxRank.value = "500";
    els.maxRankValue.textContent = "500";
    els.sortBy.value = "worldRank";

    render();
  });
}

async function load() {
  const response = await fetch("./data/colleges.json", { cache: "no-store" });
  if (!response.ok) {
    throw new Error("Missing local dataset. Run: npm run fetch:data");
  }

  state.dataset = await response.json();
  state.items = state.dataset.universities || [];
  state.countries = [...new Set(state.items.map((item) => item.country).filter(Boolean))].sort();

  const maxKnownRank = state.items.reduce((max, item) => {
    return Math.max(max, item.worldRank || 0);
  }, 500);

  els.maxRank.max = String(Math.max(500, maxKnownRank));

  setMeta();
  renderCountryOptions();
  updateRegionList();
  wireEvents();
  render();
}

load().catch((error) => {
  els.count.textContent = "Failed to load";
  els.list.innerHTML = `<p>${error.message}</p>`;
});
