import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as cheerio from "cheerio";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ROOT = path.resolve(__dirname, "..");
const WEB_DATA_DIR = path.resolve(ROOT, "web", "data");
const LOCAL_DATA_DIR = path.resolve(ROOT, "data");

const DEFAULT_DELAY_MS = 350;
const RETRIES = 3;

const EXCLUDED_GEO_SLUGS = new Set([
  "",
  "na",
  "eu",
  "as",
  "la",
  "af",
  "oc"
]);

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function argValue(flag, fallback) {
  const idx = process.argv.findIndex((x) => x === flag);
  if (idx === -1 || idx + 1 >= process.argv.length) {
    return fallback;
  }

  return process.argv[idx + 1];
}

function toNumber(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function cleanText(text) {
  return text.replace(/\s+/g, " ").trim();
}

function absoluteUrl(url) {
  if (!url) {
    return "";
  }

  if (url.startsWith("http://") || url.startsWith("https://")) {
    return url;
  }

  return `https://edurank.org${url.startsWith("/") ? "" : "/"}${url}`;
}

function geoSlugFromUrl(url) {
  const match = absoluteUrl(url).match(/\/geo\/([^/?#]+)\/?/i);
  return match ? match[1].toLowerCase() : "";
}

async function fetchHtml(url) {
  let lastError;

  for (let attempt = 1; attempt <= RETRIES; attempt += 1) {
    try {
      const response = await fetch(url, {
        headers: {
          "user-agent": "Mozilla/5.0 (compatible; colleges-local-browser/1.0)"
        }
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      return await response.text();
    } catch (error) {
      lastError = error;
      if (attempt < RETRIES) {
        await sleep(200 * attempt);
      }
    }
  }

  throw new Error(`Failed to fetch ${url}: ${String(lastError)}`);
}

function extractCountries(homeHtml) {
  const $ = cheerio.load(homeHtml);
  const countries = new Map();

  $(".item-geos a[href*='/geo/']").each((_, element) => {
    const el = $(element);
    const href = absoluteUrl(el.attr("href") || "");
    const slug = geoSlugFromUrl(href);

    if (!slug || EXCLUDED_GEO_SLUGS.has(slug)) {
      return;
    }

    const spans = el.find("span");
    const name = cleanText($(spans.get(0)).text() || el.text());
    const countText = cleanText($(spans.get(1)).text() || "").replace(/,/g, "");
    const listedUniversityCount = Number.parseInt(countText, 10) || 0;

    if (!name) {
      return;
    }

    countries.set(slug, {
      slug,
      name,
      url: href,
      listedUniversityCount
    });
  });

  return [...countries.values()].sort((a, b) => a.name.localeCompare(b.name));
}

function extractXmlLocs(xml) {
  const matches = xml.matchAll(/<loc>([^<]+)<\/loc>/g);
  return [...matches].map((match) => cleanText(match[1] || ""));
}

async function discoverCountryPagesFromSitemaps() {
  const indexXml = await fetchHtml("https://edurank.org/sitemap_index.xml");
  const sitemapUrls = extractXmlLocs(indexXml).filter((url) => /sitemap/i.test(url));

  const geoUrls = new Set();
  for (const sitemapUrl of sitemapUrls) {
    const xml = await fetchHtml(sitemapUrl);
    const locs = extractXmlLocs(xml);

    for (const loc of locs) {
      const slug = geoSlugFromUrl(loc);
      if (!slug || EXCLUDED_GEO_SLUGS.has(slug)) {
        continue;
      }

      // EduRank country pages consistently use 2-letter ISO-like slugs.
      if (!/^[a-z]{2}$/.test(slug)) {
        continue;
      }

      geoUrls.add(absoluteUrl(`/geo/${slug}/`));
    }
  }

  const countries = [...geoUrls]
    .map((url) => {
      const slug = geoSlugFromUrl(url);
      return {
        slug,
        name: slug.toUpperCase(),
        url,
        listedUniversityCount: 0
      };
    })
    .sort((a, b) => a.slug.localeCompare(b.slug));

  return countries;
}

function extractNumber(text) {
  const match = cleanText(text).match(/\d[\d,]*/);
  return match ? Number.parseInt(match[0].replace(/,/g, ""), 10) : null;
}

function extractUniversityCards(html, countryMeta) {
  const $ = cheerio.load(html);
  const rows = [];

  $(".block-cont.pt-4.mb-4").each((_, block) => {
    const card = $(block);
    const titleAnchor = card.find("h2 a[href*='/uni/']").first();
    const universityUrl = absoluteUrl(titleAnchor.attr("href") || "");
    const universityName = cleanText(titleAnchor.clone().find("span").remove().end().text());

    if (!universityName || !universityUrl.includes("/uni/")) {
      return;
    }

    const countryRankText = card.find("h2 .text-color-def").first().text();
    const countryRank = extractNumber(countryRankText);

    let worldRank = null;
    let naRank = null;
    card.find(".uni-card__rank").each((__, rankNode) => {
      const rankEl = $(rankNode);
      const rankText = cleanText(rankEl.text()).toLowerCase();
      if (rankText.includes("world")) {
        worldRank = extractNumber(rankText);
      } else if (rankText.includes("north america") || rankText.includes("europe") ||
                 rankText.includes("asia") || rankText.includes("latin america") ||
                 rankText.includes("africa") || rankText.includes("oceania")) {
        naRank = extractNumber(rankText);
      }
    });

    const geoLinks = card.find(".uni-card__geo a");
    const region = cleanText($(geoLinks.get(0)).text() || "");
    const city = cleanText($(geoLinks.get(1)).text() || "");

    const details = {};
    const labels = card.find(".uni-card__info-list dt");
    const values = card.find(".uni-card__info-list dd");
    labels.each((idx, dt) => {
      const key = cleanText($(dt).text());
      const value = cleanText($(values.get(idx)).text() || "");
      if (key && value) {
        details[key] = value;
      }
    });

    const logoUrl = absoluteUrl(card.find("img").first().attr("src") || "");

    rows.push({
      name: universityName,
      universityUrl,
      country: countryMeta.name,
      countrySlug: countryMeta.slug,
      countryPageUrl: countryMeta.url,
      countryRank,
      worldRank,
      naRank,
      region,
      city,
      logoUrl,
      details
    });
  });

  return rows;
}

function extractSubGeoLinks(html, parentSlug) {
  const $ = cheerio.load(html);
  const links = new Set();
  const prefix = `/geo/${parentSlug}/`;

  $(`a[href^="${prefix}"]`).each((_, el) => {
    const href = absoluteUrl($(el).attr("href") || "");
    const rest = href.replace(`https://edurank.org${prefix}`, "").replace(/^\//, "").replace(/\/$/, "");
    // Only include single-level sub-pages (no further slashes), skip empty (= parent)
    if (rest && !rest.includes("/")) {
      links.add(absoluteUrl(`${prefix}${rest}/`));
    }
  });

  return [...links];
}

function extractAdmissions(html) {
  const $ = cheerio.load(html);
  const requirements = {};

  $("table.adm-req tr").each((_, row) => {
    const tr = $(row);
    const label = cleanText(tr.find("th").first().text());
    const value = cleanText(tr.find("td").first().text());

    if (label && value) {
      requirements[label] = value;
    }
  });

  const description = cleanText($("meta[name='description']").attr("content") || "");
  const satMatch = description.match(/average SAT - ([\d,]+)/i);
  const actMatch = description.match(/average ACT - ([\d,]+)/i);
  const topicsMatch = description.match(/main academic topics:\s*([^\.]+)/i);
  const mainAcademicTopics = topicsMatch
    ? topicsMatch[1]
        .split(/,| and /i)
        .map((topic) => cleanText(topic))
        .filter(Boolean)
    : [];

  return {
    averageSat: satMatch ? satMatch[1].replace(/,/g, "") : "",
    averageAct: actMatch ? actMatch[1].replace(/,/g, "") : "",
    mainAcademicTopics,
    requirements
  };
}

async function main() {
  const maxCountries = toNumber(argValue("--max-countries", "0"), 0);
  const delayMs = toNumber(argValue("--delay-ms", String(DEFAULT_DELAY_MS)), DEFAULT_DELAY_MS);

  console.log("Discovering country pages from EduRank sitemaps...");
  let countries = await discoverCountryPagesFromSitemaps();

  if (!countries.length) {
    console.log("Sitemap discovery returned no countries, trying HTML selector fallback...");
    const geoHtml = await fetchHtml("https://edurank.org/geo/");
    countries = extractCountries(geoHtml);
  }

  if (!countries.length) {
    throw new Error("No countries detected from https://edurank.org/geo/");
  }

  const selectedCountries = maxCountries > 0 ? countries.slice(0, maxCountries) : countries;

  const universitiesByUrl = new Map();
  const countrySummaries = [];

  for (let i = 0; i < selectedCountries.length; i += 1) {
    const country = selectedCountries[i];
    console.log(`[${i + 1}/${selectedCountries.length}] Fetching ${country.name}...`);

    try {
      const html = await fetchHtml(country.url);

      // Replace short code with page heading for a user-friendly country name.
      const $ = cheerio.load(html);
      const heading = cleanText($("h1").first().text() || "");
      const prettyCountryName = [
        /^best univers(?:ity|ities) in\s+/i,
        /^list of \d+ best univers(?:ity|ities) in\s+/i,
        /^top \d+ best univers(?:ity|ities) in\s+/i
      ].reduce((value, pattern) => value.replace(pattern, ""), heading)
        .replace(/\s*\[[^\]]+\]\s*$/i, "")
        .trim();

      const normalizedCountry = {
        ...country,
        name: prettyCountryName || country.name
      };

      // For U.S., also scrape state sub-pages to get all listed universities.
      let allCards = extractUniversityCards(html, normalizedCountry);
      if (normalizedCountry.slug === "us") {
        const subGeoLinks = extractSubGeoLinks(html, "us");
        console.log(`  Found ${subGeoLinks.length} US state sub-pages`);
        for (const subUrl of subGeoLinks) {
          try {
            await sleep(delayMs);
            const subHtml = await fetchHtml(subUrl);
            const subCards = extractUniversityCards(subHtml, normalizedCountry);
            for (const c of subCards) {
              // Only add if not already seen from the main page
              if (!allCards.some((x) => x.universityUrl === c.universityUrl)) {
                allCards.push(c);
              }
            }
          } catch (subError) {
            console.warn(`  Failed to fetch ${subUrl}: ${subError.message}`);
          }
        }
        console.log(`  Total US universities before admissions: ${allCards.length}`);
      }

      const enrichedCards = [];

      for (const uni of allCards) {
        if (normalizedCountry.slug === "us") {
          try {
            const uniHtml = await fetchHtml(uni.universityUrl);
            uni.admissions = extractAdmissions(uniHtml);
          } catch (admissionsError) {
            uni.admissions = {
              averageSat: uni.details?.["Average SAT"] || "",
              averageAct: uni.details?.["Average ACT"] || "",
              requirements: {},
              error: String(admissionsError)
            };
          }
        }

        enrichedCards.push(uni);

        if (normalizedCountry.slug === "us") {
          await sleep(Math.min(100, delayMs));
        }
      }

      for (const uni of enrichedCards) {
        if (!universitiesByUrl.has(uni.universityUrl)) {
          universitiesByUrl.set(uni.universityUrl, uni);
        }
      }

      countrySummaries.push({
        ...normalizedCountry,
        importedUniversities: enrichedCards.length
      });
    } catch (error) {
      countrySummaries.push({
        ...country,
        importedUniversities: 0,
        error: String(error)
      });
    }

    await sleep(delayMs);
  }

  const universities = [...universitiesByUrl.values()].sort((a, b) => {
    const rankA = a.worldRank ?? Number.MAX_SAFE_INTEGER;
    const rankB = b.worldRank ?? Number.MAX_SAFE_INTEGER;
    if (rankA !== rankB) {
      return rankA - rankB;
    }

    return a.name.localeCompare(b.name);
  });

  const payload = {
    source: "https://edurank.org/",
    attribution: "Data sourced from EduRank.org. Check terms before redistribution.",
    fetchedAt: new Date().toISOString(),
    stats: {
      countriesFound: countries.length,
      countriesImported: selectedCountries.length,
      universitiesImported: universities.length
    },
    countries: countrySummaries,
    universities
  };

  await mkdir(WEB_DATA_DIR, { recursive: true });
  await mkdir(LOCAL_DATA_DIR, { recursive: true });

  const pretty = `${JSON.stringify(payload, null, 2)}\n`;
  await writeFile(path.join(WEB_DATA_DIR, "colleges.json"), pretty, "utf8");
  await writeFile(path.join(LOCAL_DATA_DIR, "colleges.json"), pretty, "utf8");

  console.log(`Done. Imported ${universities.length} universities from ${selectedCountries.length} countries.`);
  console.log("Saved:");
  console.log(` - ${path.join(WEB_DATA_DIR, "colleges.json")}`);
  console.log(` - ${path.join(LOCAL_DATA_DIR, "colleges.json")}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
