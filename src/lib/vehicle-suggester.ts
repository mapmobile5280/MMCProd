export interface VehicleSuggestion {
  year: string;
  make: string;
  model: string;
  type: string;
  fitment: "fits" | "mismatch" | "unknown";
  fitmentLabel?: string;
  score: number;
}

interface CatalogModel {
  name: string;
  type: string;
  aliases?: string[];
}

interface CatalogMake {
  make: string;
  aliases?: string[];
  models: CatalogModel[];
}

interface HarnessRule {
  pattern: RegExp;
  makes: string[];
  models?: string[];
  label: string;
}

export interface HarnessFitment {
  makes: string[];
  models?: string[];
  label: string;
}

const CURRENT_YEAR = new Date().getFullYear();

const CATALOG: CatalogMake[] = [
  { make: "Ford", aliases: ["forde"], models: [
    { name: "F-150", type: "Truck", aliases: ["f150", "f 150"] },
    { name: "F-250", type: "Truck", aliases: ["f250", "f 250"] },
    { name: "Ranger", type: "Truck" },
    { name: "Mustang", type: "Coupe" },
    { name: "Explorer", type: "SUV" },
    { name: "Escape", type: "SUV" },
    { name: "Bronco", type: "SUV" },
    { name: "Fusion", type: "Sedan" },
  ]},
  { make: "Ram", aliases: ["dodge ram"], models: [
    { name: "1500", type: "Truck" },
    { name: "2500", type: "Truck" },
    { name: "3500", type: "Truck" },
    { name: "ProMaster", type: "Van" },
  ]},
  { make: "Chevrolet", aliases: ["chevy"], models: [
    { name: "Silverado 1500", type: "Truck", aliases: ["silverado"] },
    { name: "Colorado", type: "Truck" },
    { name: "Equinox", type: "SUV" },
    { name: "Tahoe", type: "SUV" },
    { name: "Suburban", type: "SUV" },
    { name: "Camaro", type: "Coupe" },
    { name: "Corvette", type: "Coupe" },
    { name: "Malibu", type: "Sedan" },
    { name: "Traverse", type: "SUV" },
    { name: "Blazer", type: "SUV" },
  ]},
  { make: "GMC", models: [
    { name: "Sierra 1500", type: "Truck", aliases: ["sierra"] },
    { name: "Canyon", type: "Truck" },
    { name: "Yukon", type: "SUV" },
    { name: "Acadia", type: "SUV" },
    { name: "Terrain", type: "SUV" },
  ]},
  { make: "Toyota", models: [
    { name: "Camry", type: "Sedan" },
    { name: "Corolla", type: "Sedan" },
    { name: "RAV4", type: "SUV", aliases: ["rav 4"] },
    { name: "Tacoma", type: "Truck" },
    { name: "Tundra", type: "Truck" },
    { name: "4Runner", type: "SUV", aliases: ["4 runner", "four runner"] },
    { name: "Highlander", type: "SUV" },
    { name: "Sienna", type: "Van" },
  ]},
  { make: "Honda", models: [
    { name: "Civic", type: "Sedan" },
    { name: "Accord", type: "Sedan" },
    { name: "CR-V", type: "SUV", aliases: ["crv", "cr v"] },
    { name: "Pilot", type: "SUV" },
    { name: "Ridgeline", type: "Truck" },
    { name: "Odyssey", type: "Van" },
    { name: "HR-V", type: "SUV", aliases: ["hrv", "hr v"] },
  ]},
  { make: "Nissan", models: [
    { name: "Altima", type: "Sedan" },
    { name: "Sentra", type: "Sedan" },
    { name: "Rogue", type: "SUV" },
    { name: "Frontier", type: "Truck" },
    { name: "Titan", type: "Truck" },
    { name: "Pathfinder", type: "SUV" },
    { name: "Murano", type: "SUV" },
  ]},
  { make: "Jeep", models: [
    { name: "Wrangler", type: "SUV" },
    { name: "Grand Cherokee", type: "SUV", aliases: ["grand cherokee", "cherokee"] },
    { name: "Gladiator", type: "Truck" },
    { name: "Compass", type: "SUV" },
    { name: "Renegade", type: "SUV" },
  ]},
  { make: "Dodge", models: [
    { name: "Charger", type: "Sedan" },
    { name: "Challenger", type: "Coupe" },
    { name: "Durango", type: "SUV" },
    { name: "Hornet", type: "SUV" },
  ]},
  { make: "Chrysler", models: [
    { name: "300", type: "Sedan" },
    { name: "Pacifica", type: "Van" },
  ]},
  { make: "Hyundai", models: [
    { name: "Elantra", type: "Sedan" },
    { name: "Sonata", type: "Sedan" },
    { name: "Tucson", type: "SUV" },
    { name: "Santa Fe", type: "SUV", aliases: ["santafe"] },
    { name: "Kona", type: "SUV" },
    { name: "Palisade", type: "SUV" },
  ]},
  { make: "Kia", models: [
    { name: "Forte", type: "Sedan" },
    { name: "K5", type: "Sedan" },
    { name: "Sportage", type: "SUV" },
    { name: "Sorento", type: "SUV" },
    { name: "Telluride", type: "SUV" },
    { name: "Soul", type: "SUV" },
  ]},
  { make: "Subaru", models: [
    { name: "Outback", type: "SUV" },
    { name: "Forester", type: "SUV" },
    { name: "Crosstrek", type: "SUV" },
    { name: "Impreza", type: "Sedan" },
    { name: "WRX", type: "Sedan" },
    { name: "Ascent", type: "SUV" },
  ]},
  { make: "Mazda", models: [
    { name: "Mazda3", type: "Sedan", aliases: ["mazda 3"] },
    { name: "Mazda6", type: "Sedan", aliases: ["mazda 6"] },
    { name: "CX-5", type: "SUV", aliases: ["cx5", "cx 5"] },
    { name: "CX-9", type: "SUV", aliases: ["cx9", "cx 9"] },
    { name: "CX-30", type: "SUV", aliases: ["cx30", "cx 30"] },
    { name: "MX-5", type: "Coupe", aliases: ["mx5", "miata"] },
  ]},
  { make: "Tesla", models: [
    { name: "Model 3", type: "Sedan", aliases: ["model3"] },
    { name: "Model Y", type: "SUV", aliases: ["modely"] },
    { name: "Model S", type: "Sedan", aliases: ["models"] },
    { name: "Model X", type: "SUV", aliases: ["modelx"] },
  ]},
  { make: "BMW", models: [
    { name: "3 Series", type: "Sedan", aliases: ["330i", "328i"] },
    { name: "5 Series", type: "Sedan", aliases: ["530i", "540i"] },
    { name: "X3", type: "SUV" },
    { name: "X5", type: "SUV" },
  ]},
  { make: "Mercedes-Benz", aliases: ["mercedes", "benz"], models: [
    { name: "C-Class", type: "Sedan", aliases: ["c class", "c300"] },
    { name: "E-Class", type: "Sedan", aliases: ["e class", "e350"] },
    { name: "GLC", type: "SUV" },
    { name: "GLE", type: "SUV" },
  ]},
  { make: "Audi", models: [
    { name: "A4", type: "Sedan" },
    { name: "A6", type: "Sedan" },
    { name: "Q5", type: "SUV" },
    { name: "Q7", type: "SUV" },
  ]},
  { make: "Volkswagen", aliases: ["vw"], models: [
    { name: "Jetta", type: "Sedan" },
    { name: "Golf", type: "Sedan" },
    { name: "Tiguan", type: "SUV" },
    { name: "Atlas", type: "SUV" },
    { name: "Passat", type: "Sedan" },
  ]},
  { make: "Lexus", models: [
    { name: "RX", type: "SUV" },
    { name: "ES", type: "Sedan" },
    { name: "NX", type: "SUV" },
    { name: "GX", type: "SUV" },
  ]},
  { make: "Acura", models: [
    { name: "MDX", type: "SUV" },
    { name: "RDX", type: "SUV" },
    { name: "TLX", type: "Sedan" },
  ]},
  { make: "Infiniti", models: [
    { name: "Q50", type: "Sedan" },
    { name: "QX60", type: "SUV" },
  ]},
  { make: "Cadillac", models: [
    { name: "Escalade", type: "SUV" },
    { name: "XT5", type: "SUV" },
    { name: "CT5", type: "Sedan" },
  ]},
  { make: "Buick", models: [
    { name: "Enclave", type: "SUV" },
    { name: "Encore", type: "SUV" },
  ]},
  { make: "Mitsubishi", models: [
    { name: "Outlander", type: "SUV" },
    { name: "Eclipse Cross", type: "SUV" },
  ]},
  { make: "Volvo", models: [
    { name: "XC90", type: "SUV" },
    { name: "XC60", type: "SUV" },
  ]},
  { make: "Land Rover", aliases: ["landrover", "rover"], models: [
    { name: "Range Rover", type: "SUV", aliases: ["rangerover"] },
    { name: "Discovery", type: "SUV" },
  ]},
  { make: "Porsche", models: [
    { name: "911", type: "Coupe" },
    { name: "Cayenne", type: "SUV" },
    { name: "Macan", type: "SUV" },
  ]},
  { make: "Mini", models: [
    { name: "Cooper", type: "Coupe" },
    { name: "Countryman", type: "SUV" },
  ]},
];

const HARNESS_RULES: HarnessRule[] = [
  { pattern: /kit[- ]?f150|f-150/i, makes: ["Ford"], models: ["F-150"], label: "Ford F-150 harness" },
  { pattern: /kit[- ]?ram1/i, makes: ["Ram"], label: "Ram harness" },
  { pattern: /kit[- ]?jee1|kit[- ]?wra1/i, makes: ["Jeep"], label: "Jeep harness" },
  { pattern: /kit[- ]?toy1|hrn-rr-to2|evo-toyt1|ads-thr-tl9/i, makes: ["Toyota", "Lexus"], label: "Toyota/Lexus harness" },
  { pattern: /kit[- ]?gm1|kit[- ]?gm2|ads-alsl-gm|ads-thr-gm/i, makes: ["Chevrolet", "GMC", "Buick", "Cadillac"], label: "GM harness" },
  { pattern: /kit[- ]?cha1|evo-chrt6|ads-thr-ch/i, makes: ["Chrysler", "Dodge", "Jeep", "Ram"], label: "Chrysler/Dodge harness" },
  { pattern: /hrn-rr-ho1|evo-hond2|ads-thr-hk2/i, makes: ["Honda", "Hyundai", "Kia"], label: "Honda/Hyundai harness" },
  { pattern: /evo-nis1|ads-thr-ni3/i, makes: ["Nissan", "Infiniti"], label: "Nissan harness" },
  { pattern: /evo-fort3/i, makes: ["Ford", "Lincoln"], label: "Ford harness" },
  { pattern: /ads-thr-su1/i, makes: ["Subaru"], label: "Subaru harness" },
  { pattern: /ads-thr-bm1/i, makes: ["BMW", "Mini"], label: "BMW harness" },
];

export function getHarnessFitments(items: { name: string }[]): HarnessFitment[] {
  const text = items.map((item) => item.name).join(" ");
  return HARNESS_RULES.filter((rule) => rule.pattern.test(text)).map(({ makes, models, label }) => ({
    makes,
    models,
    label,
  }));
}

function normalize(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function compact(value: string): string {
  return normalize(value).replace(/\s+/g, "");
}

function tokens(value: string): string[] {
  return normalize(value).split(" ").filter(Boolean);
}

function editDistance(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
      );
    }
  }
  return dp[a.length][b.length];
}

function tokenMatches(token: string, target: string): boolean {
  if (token === target) return true;
  if (token.length >= 3 && target.startsWith(token)) return true;
  if (token.length >= 5 && target.length >= 5 && editDistance(token, target) <= 1) return true;
  return false;
}

export function suggestVehicles(
  query: string,
  fitments: HarnessFitment[] = [],
  limit = 5
): VehicleSuggestion[] {
  const normalized = normalize(query);
  if (normalized.length < 2) return [];

  const yearMatch = normalized.match(/\b(19[89]\d|20[0-2]\d)\b/);
  const year = yearMatch ? yearMatch[1] : String(CURRENT_YEAR);
  const queryTokens = tokens(normalized).filter((token) => token !== year);
  const queryCompact = compact(normalized);

  const scored: VehicleSuggestion[] = [];

  CATALOG.forEach((makeEntry, makeIndex) => {
    const makeNames = [makeEntry.make, ...(makeEntry.aliases || [])].map(normalize);
    const makeMatched =
      makeNames.some((name) => queryCompact.includes(compact(name))) ||
      (makeEntry.aliases || []).some((alias) => queryCompact.includes(compact(alias))) ||
      queryTokens.some((token) => makeNames.some((name) => tokenMatches(token, compact(name))));

    let perMake = 0;
    makeEntry.models.forEach((model, modelIndex) => {
      const modelNames = [model.name, ...(model.aliases || [])].map(normalize);
      const modelMatched =
        modelNames.some((name) => queryCompact.includes(compact(name))) ||
        queryTokens.some((token) => modelNames.some((name) => tokenMatches(token, compact(name))));

      if (!makeMatched && !modelMatched) return;
      if (makeMatched && !modelMatched && perMake >= 2) return;

      let score = 10 - makeIndex * 0.1 - modelIndex * 0.05;
      if (makeMatched) score += 4;
      if (modelMatched) score += 8;

      const fits = fitments.find(
        (fitment) =>
          fitment.makes.some((make) => make.toLowerCase() === makeEntry.make.toLowerCase()) &&
          (!fitment.models || fitment.models.some((name) => compact(name) === compact(model.name)))
      );
      if (fits) score += 12;
      if (fitments.length > 0 && !fits) score -= 8;

      scored.push({
        year,
        make: makeEntry.make,
        model: model.name,
        type: model.type,
        fitment: fits ? "fits" : fitments.length > 0 ? "mismatch" : "unknown",
        fitmentLabel: fits ? fits.label : undefined,
        score,
      });
      if (makeMatched && !modelMatched) perMake += 1;
    });
  });

  const seen = new Set<string>();
  return scored
    .sort((a, b) => b.score - a.score)
    .filter((suggestion) => {
      const key = `${suggestion.make}-${suggestion.model}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, limit);
}
