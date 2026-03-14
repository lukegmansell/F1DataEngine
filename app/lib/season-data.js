const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..", "..");
const SOURCES_DIR = path.join(ROOT, "Sources");
const STANDARD_COMPETITIVE = [
  "Free Practice 1",
  "Free Practice 2",
  "Free Practice 3",
  "Qualifying",
  "Race",
];
const SPRINT_COMPETITIVE = [
  "Free Practice 1",
  "Sprint Qualifying",
  "Sprint",
  "Qualifying",
  "Race",
];
const SESSION_ORDER = [
  "Weekend",
  "Free Practice 1",
  "Free Practice 2",
  "Free Practice 3",
  "Sprint Qualifying",
  "Sprint",
  "Qualifying",
  "Race",
  "FIA Communications",
  "Press Conferences",
];
const TEAM_COLORS = {
  "Mercedes-AMG PETRONAS F1 Team": "#00D2BE",
  "Scuderia Ferrari HP": "#DC0000",
  "McLaren Mastercard F1 Team": "#FF8700",
  "Oracle Red Bull Racing": "#1E5BC6",
  "BWT Alpine F1 Team": "#FF87BC",
  "Aston Martin Aramco F1 Team": "#229971",
  "Visa Cash App Racing Bulls F1 Team": "#6692FF",
  "TGR Haas F1 Team": "#B6BABD",
  "Audi Revolut F1 Team": "#7A7A7A",
  "Cadillac Formula 1 Team": "#2048A5",
};

function exists(filePath) {
  return fs.existsSync(filePath);
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function cleanText(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function slugify(value) {
  return cleanText(value)
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function formatDriverName(value) {
  const parts = cleanText(value).split(" ").filter(Boolean);
  if (!parts.length) return "";
  return parts
    .map((part, index) => {
      if (index === parts.length - 1) {
        return part.charAt(0) + part.slice(1).toLowerCase();
      }
      return part.charAt(0).toUpperCase() + part.slice(1).toLowerCase();
    })
    .join(" ");
}

function shortDriverName(value) {
  const formatted = formatDriverName(value).split(" ");
  if (formatted.length < 2) return formatted.join(" ");
  return `${formatted[0][0]}. ${formatted[formatted.length - 1]}`;
}

function teamColor(team) {
  return TEAM_COLORS[team] || "#6BA4C8";
}

function toNumber(value) {
  const numeric = Number.parseFloat(String(value || "").replace(/[^0-9.-]/g, ""));
  return Number.isFinite(numeric) ? numeric : null;
}

function toInt(value) {
  const numeric = Number.parseInt(String(value || ""), 10);
  return Number.isFinite(numeric) ? numeric : null;
}

function timeToSeconds(value) {
  const cleaned = cleanText(value);
  if (!cleaned || /lap/i.test(cleaned) || cleaned === "INCOMPLETE") {
    return null;
  }
  if (/^\d+(\.\d+)?$/.test(cleaned)) {
    return Number.parseFloat(cleaned);
  }
  const parts = cleaned.split(":").map((part) => Number.parseFloat(part));
  if (parts.some((part) => Number.isNaN(part))) {
    return null;
  }
  if (parts.length === 2) {
    return parts[0] * 60 + parts[1];
  }
  if (parts.length === 3) {
    return parts[0] * 3600 + parts[1] * 60 + parts[2];
  }
  return null;
}

function formatGap(seconds) {
  if (!Number.isFinite(seconds)) return "n/a";
  return `+${seconds.toFixed(seconds >= 10 ? 1 : 3)}s`;
}

function mean(values) {
  const valid = values.filter((value) => Number.isFinite(value));
  if (!valid.length) return null;
  return valid.reduce((total, value) => total + value, 0) / valid.length;
}

function sum(values) {
  return values.reduce((total, value) => total + value, 0);
}

function confidenceLabel(score) {
  if (score >= 0.8) return "High confidence";
  if (score >= 0.62) return "Medium confidence";
  return "Low confidence";
}

function inversePositionScore(position, fieldSize = 20) {
  if (!Number.isFinite(position)) return 0.5;
  if (fieldSize <= 1) return 1;
  return Math.max(0, 1 - (position - 1) / (fieldSize - 1));
}

function loadCalendarIndex() {
  const calendarPath = path.join(
    SOURCES_DIR,
    "2026 Formula One Calendar",
    "2026 Formula One Calendar.json"
  );
  if (!exists(calendarPath)) {
    return new Map();
  }
  const payload = readJson(calendarPath);
  const index = new Map();
  for (const race of payload.races || []) {
    index.set(slugify(race.gp || ""), race);
  }
  return index;
}

function loadBundle(weekendDir, sessionName) {
  const processedDir = path.join(weekendDir, sessionName, "Processed");
  const manifestPath = path.join(processedDir, "_manifest.json");
  if (!exists(manifestPath)) {
    return null;
  }
  const manifest = readJson(manifestPath);
  const artifacts = {};
  for (const item of manifest.items || []) {
    if (!item.normalized_json) {
      continue;
    }
    const artifactPath = path.join(processedDir, item.normalized_json);
    if (!exists(artifactPath)) {
      continue;
    }
    const payload = readJson(artifactPath);
    const kind = item.normalized_kind || payload.kind || item.source_type || "artifact";
    if (!artifacts[kind]) {
      artifacts[kind] = [];
    }
    artifacts[kind].push({
      ...payload,
      _sourceFile: item.source_file,
    });
  }
  return {
    manifest,
    artifacts,
    processedDir,
  };
}

function firstArtifact(bundle, kind) {
  return bundle && bundle.artifacts[kind] ? bundle.artifacts[kind][0] : null;
}

function allRows(bundle, kind) {
  const payloads = (bundle && bundle.artifacts[kind]) || [];
  return payloads.flatMap((payload) => payload.rows || []);
}

function articleSummaries(bundle) {
  const articles = (bundle && bundle.artifacts.html_article) || [];
  return articles.map((article) => ({
    title: cleanText(article.article_title || article.title || article._sourceFile),
    paragraphCount: article.paragraph_count || 0,
  }));
}

function buildLapsMap(bundle) {
  const laps = new Map();
  for (const row of allRows(bundle, "on_track_analysis")) {
    const current = laps.get(row.driver) || 0;
    laps.set(row.driver, current + (toInt(row.laps) || 0));
  }
  return laps;
}

function buildSpeedRankMap(bundle) {
  const ranks = new Map();
  for (const row of allRows(bundle, "maximum_speeds")) {
    const current = ranks.get(row.driver) || [];
    if (row.measurement_point === "speed_trap" || row.measurement_point === "finish_line") {
      current.push(inversePositionScore(toInt(row.rank) || 20, 20));
    }
    ranks.set(row.driver, current);
  }
  return new Map(
    [...ranks.entries()].map(([driver, values]) => [driver, mean(values) || 0.5])
  );
}

function buildPracticeSummary(sessionName, bundle) {
  const classification = firstArtifact(bundle, "session_classification");
  if (!classification || !(classification.rows || []).length) {
    return null;
  }
  const leaderboard = classification.rows.slice(0, 5).map((row) => ({
    position: toInt(row.position) || 0,
    driver: formatDriverName(row.driver),
    shortName: shortDriverName(row.driver),
    rawDriver: row.driver,
    team: row.team,
    teamColor: teamColor(row.team),
    time: row.session_time,
    gap: row.gap || "",
    laps: toInt(row.laps) || 0,
  }));
  const speedTrap = allRows(bundle, "maximum_speeds").find(
    (row) => row.measurement_point === "speed_trap" && String(row.rank) === "1"
  );
  const lapTotals = buildLapsMap(bundle);
  const workloadLeader = [...lapTotals.entries()]
    .sort((left, right) => right[1] - left[1])
    .map(([driver, laps]) => ({ driver: formatDriverName(driver), rawDriver: driver, laps }))[0];
  const weather = firstArtifact(bundle, "weather_report");
  const leader = leaderboard[0];
  return {
    type: "practice",
    headline: `${leader.driver} led ${sessionName}`,
    leaderboard,
    stats: [
      { label: "Fastest time", value: leader.time || "n/a" },
      { label: "Gap to P2", value: leaderboard[1] ? formatGap(toNumber(leaderboard[1].gap) || 0) : "n/a" },
      { label: "Speed trap", value: speedTrap ? `${formatDriverName(speedTrap.driver)} · ${speedTrap.speed_kmh} km/h` : "n/a" },
      { label: "Most laps", value: workloadLeader ? `${workloadLeader.driver} · ${workloadLeader.laps}` : "n/a" },
    ],
    highlights: [
      `${leader.driver} set the benchmark on ${leader.time}.`,
      speedTrap ? `${formatDriverName(speedTrap.driver)} was quickest through the trap at ${speedTrap.speed_kmh} km/h.` : null,
      workloadLeader ? `${workloadLeader.driver} logged the heaviest run plan with ${workloadLeader.laps} laps.` : null,
      weather ? `Track peaked at ${weather.track_temp_max_c || "n/a"}°C with air up to ${weather.air_temp_max_c || "n/a"}°C.` : null,
    ].filter(Boolean),
  };
}

function bestQualifyingTime(row) {
  return row.q3_time || row.q2_time || row.q1_time || "";
}

function buildQualifyingSummary(sessionName, bundle) {
  const classification = firstArtifact(bundle, "qualifying_classification");
  if (!classification || !(classification.rows || []).length) {
    return null;
  }
  const leaderboard = classification.rows.slice(0, 10).map((row) => ({
    position: toInt(row.position) || 0,
    driver: formatDriverName(row.driver),
    shortName: shortDriverName(row.driver),
    rawDriver: row.driver,
    team: row.team,
    teamColor: teamColor(row.team),
    bestTime: bestQualifyingTime(row),
  }));
  const pole = leaderboard[0];
  const weather = firstArtifact(bundle, "weather_report");
  const speedTrap = allRows(bundle, "maximum_speeds").find(
    (row) => row.measurement_point === "speed_trap" && String(row.rank) === "1"
  );
  return {
    type: "qualifying",
    headline: `${pole.driver} secured ${sessionName === "Qualifying" ? "pole" : `P1 in ${sessionName}`}`,
    leaderboard,
    stats: [
      { label: "Pole time", value: pole.bestTime || "n/a" },
      { label: "Front row", value: leaderboard[1] ? `${pole.driver} / ${leaderboard[1].driver}` : pole.driver },
      { label: "Speed trap", value: speedTrap ? `${formatDriverName(speedTrap.driver)} · ${speedTrap.speed_kmh} km/h` : "n/a" },
      { label: "Weather", value: weather ? `${weather.track_temp_max_c || "n/a"}°C track` : "n/a" },
    ],
    highlights: [
      `${pole.driver} converted the fastest lap of the session with ${pole.bestTime || "n/a"}.`,
      leaderboard[1] ? `${leaderboard[1].driver} completed the front row.` : null,
      speedTrap ? `${formatDriverName(speedTrap.driver)} hit the best trap speed at ${speedTrap.speed_kmh} km/h.` : null,
    ].filter(Boolean),
  };
}

function buildRaceSummary(bundle) {
  const classification = firstArtifact(bundle, "race_classification");
  if (!classification || !(classification.rows || []).length) {
    return null;
  }
  const leaderboard = classification.rows.slice(0, 10).map((row) => ({
    position: toInt(row.position) || 0,
    driver: formatDriverName(row.driver),
    shortName: shortDriverName(row.driver),
    rawDriver: row.driver,
    team: row.team,
    teamColor: teamColor(row.team),
    gap: row.gap || "",
    raceTime: row.race_time || "",
    points: toInt(row.points) || 0,
  }));
  const winner = leaderboard[0];
  const fastestLap = allRows(bundle, "fastest_laps")[0];
  const pitStopLeader = allRows(bundle, "pit_stop_summary")
    .filter((row) => timeToSeconds(row.stop_duration) !== null)
    .sort((left, right) => timeToSeconds(left.stop_duration) - timeToSeconds(right.stop_duration))[0];
  const stints = buildLapsMap(bundle);
  const winnerMileage = stints.get(winner.rawDriver) || 0;
  const weather = firstArtifact(bundle, "weather_report");
  return {
    type: "race",
    headline: `${winner.driver} won the Grand Prix`,
    leaderboard,
    stats: [
      { label: "Winning time", value: winner.raceTime || "n/a" },
      { label: "Podium gap", value: leaderboard[2] ? formatGap(toNumber(leaderboard[2].gap) || 0) : "n/a" },
      {
        label: "Fastest lap",
        value: fastestLap ? `${formatDriverName(fastestLap.driver)} · ${fastestLap.lap_time}` : "n/a",
      },
      {
        label: "Fastest stop",
        value: pitStopLeader ? `${formatDriverName(pitStopLeader.driver)} · ${pitStopLeader.stop_duration}s` : "n/a",
      },
    ],
    highlights: [
      `${winner.driver} converted the weekend into victory for ${winner.team}.`,
      leaderboard[1] ? `${leaderboard[1].driver} finished P2, ${leaderboard[2] ? `${leaderboard[2].driver} completed the podium.` : "forming the front of the classification."}` : null,
      fastestLap ? `${formatDriverName(fastestLap.driver)} set the race benchmark with a ${fastestLap.lap_time} fastest lap.` : null,
      pitStopLeader ? `${formatDriverName(pitStopLeader.driver)}'s crew delivered the quickest stop in ${pitStopLeader.stop_duration}s.` : null,
      winnerMileage ? `${winner.driver} covered ${winnerMileage} laps across the on-track analysis stints.` : null,
      weather ? `Sunday ran with track temperatures up to ${weather.track_temp_max_c || "n/a"}°C.` : null,
    ].filter(Boolean),
  };
}

function buildSupportSummary(sessionName, bundle) {
  if (!bundle) return null;
  const articles = articleSummaries(bundle);
  if (!articles.length) {
    return {
      type: "support",
      headline: sessionName,
      articles: [],
      stats: [{ label: "Processed files", value: String(bundle.manifest.processed_files || 0) }],
      highlights: [],
    };
  }
  return {
    type: "support",
    headline: sessionName,
    articles,
    stats: [
      { label: "Documents", value: String(articles.length) },
      { label: "Longest read", value: `${Math.max(...articles.map((article) => article.paragraphCount || 0))} paragraphs` },
    ],
    highlights: articles.slice(0, 3).map((article) => article.title),
  };
}

function buildWeekendRaw(weekendDir, calendarIndex) {
  const metadataPath = path.join(weekendDir, "Weekend", "metadata.json");
  if (!exists(metadataPath)) {
    return null;
  }
  const metadata = readJson(metadataPath);
  const calendarHint = calendarIndex.get(slugify(metadata.event_name || ""));
  const bundles = new Map();
  for (const sessionName of SESSION_ORDER) {
    const bundle = loadBundle(weekendDir, sessionName);
    if (bundle) {
      bundles.set(sessionName, bundle);
    }
  }
  return {
    weekendDir,
    metadata,
    calendarHint,
    bundles,
  };
}

function competitiveOrder(weekendFormat) {
  return weekendFormat === "sprint" ? SPRINT_COMPETITIVE : STANDARD_COMPETITIVE;
}

function buildPriors(previousWeekends) {
  const driverQual = new Map();
  const driverRace = new Map();
  const teamQual = new Map();
  const teamRace = new Map();

  const append = (store, key, position) => {
    if (!Number.isFinite(position)) return;
    const current = store.get(key) || [];
    current.push(position);
    store.set(key, current);
  };

  for (const weekend of previousWeekends) {
    const qual = firstArtifact(weekend.bundles.get("Qualifying"), "qualifying_classification");
    if (qual && qual.rows) {
      for (const row of qual.rows) {
        append(driverQual, row.driver, toInt(row.position));
        append(teamQual, row.team, toInt(row.position));
      }
    }
    const race = firstArtifact(weekend.bundles.get("Race"), "race_classification");
    if (race && race.rows) {
      for (const row of race.rows) {
        append(driverRace, row.driver, toInt(row.position));
        append(teamRace, row.team, toInt(row.position));
      }
    }
  }

  const avgMap = (store) =>
    new Map([...store.entries()].map(([key, values]) => [key, mean(values)]));

  return {
    driverQual: avgMap(driverQual),
    driverRace: avgMap(driverRace),
    teamQual: avgMap(teamQual),
    teamRace: avgMap(teamRace),
  };
}

function collectPracticeSignals(weekend) {
  const weights = {
    "Free Practice 1": 0.2,
    "Free Practice 2": 0.3,
    "Free Practice 3": 0.5,
  };
  const availableSessions = STANDARD_COMPETITIVE.slice(0, 3).filter((name) => weekend.bundles.has(name));
  const weightTotal = sum(availableSessions.map((name) => weights[name]));
  const signals = new Map();

  const ensureSignal = (driver, team, carNo) => {
    if (!signals.has(driver)) {
      signals.set(driver, {
        driver,
        team,
        carNo,
        practiceScore: 0,
        practicePositions: [],
        speedScores: [],
        longRunLaps: 0,
      });
    }
    return signals.get(driver);
  };

  for (const sessionName of availableSessions) {
    const bundle = weekend.bundles.get(sessionName);
    const classification = firstArtifact(bundle, "session_classification");
    if (!classification || !(classification.rows || []).length) {
      continue;
    }
    const weight = weights[sessionName] / weightTotal;
    const fieldSize = classification.rows.length;
    for (const row of classification.rows) {
      const signal = ensureSignal(row.driver, row.team, row.car_no);
      const position = toInt(row.position) || fieldSize;
      const gapSeconds = timeToSeconds(row.gap);
      const posScore = inversePositionScore(position, fieldSize);
      const gapScore = gapSeconds === null ? 1 : Math.max(0, 1 - Math.min(gapSeconds, 1.6) / 1.6);
      const lapsScore = Math.min((toInt(row.laps) || 0) / 30, 1);
      signal.practiceScore += weight * (0.6 * posScore + 0.3 * gapScore + 0.1 * lapsScore);
      signal.practicePositions.push(position);
    }
    const speeds = buildSpeedRankMap(bundle);
    for (const [driver, score] of speeds.entries()) {
      const signal = signals.get(driver);
      if (signal) {
        signal.speedScores.push(score);
      }
    }
    for (const [driver, laps] of buildLapsMap(bundle).entries()) {
      const signal = signals.get(driver);
      if (signal) {
        signal.longRunLaps += laps;
      }
    }
  }

  const maxLongRun = Math.max(
    1,
    ...[...signals.values()].map((signal) => signal.longRunLaps)
  );
  for (const signal of signals.values()) {
    signal.speedScore = mean(signal.speedScores) || 0.5;
    signal.avgPracticePosition = mean(signal.practicePositions);
    signal.longRunScore = signal.longRunLaps / maxLongRun;
  }
  return {
    sessions: availableSessions,
    signals,
  };
}

function buildPredictionEntry(position, signal, score) {
  const avgPos = signal.avgPracticePosition;
  const movement = Number.isFinite(avgPos) ? avgPos - position : 0;
  return {
    position,
    driver: formatDriverName(signal.driver),
    shortName: shortDriverName(signal.driver),
    rawDriver: signal.driver,
    team: signal.team,
    teamColor: teamColor(signal.team),
    score,
    scoreLabel: `${Math.round(score * 100)} form`,
    movement: Number.isFinite(movement) ? movement : 0,
  };
}

function predictQualifying(weekend, priors, practiceContext, label) {
  const entries = [];
  for (const signal of practiceContext.signals.values()) {
    const driverPrior = inversePositionScore(priors.driverQual.get(signal.driver), 20);
    const teamPrior = inversePositionScore(priors.teamQual.get(signal.team), 20);
    const finalScore =
      0.65 * signal.practiceScore +
      0.15 * signal.speedScore +
      0.1 * driverPrior +
      0.1 * teamPrior;
    entries.push({ signal, finalScore });
  }
  if (!entries.length) {
    return null;
  }
  entries.sort((left, right) => right.finalScore - left.finalScore);
  const confidence = Math.min(
    0.9,
    0.35 + practiceContext.sessions.length * 0.16 + (priors.driverQual.size ? 0.08 : 0)
  );
  const leaderboard = entries.slice(0, 10).map((entry, index) =>
    buildPredictionEntry(index + 1, entry.signal, entry.finalScore)
  );
  const projectedPole = leaderboard[0];
  return {
    sessionName: label,
    confidence,
    confidenceLabel: confidenceLabel(confidence),
    sourceSessions: practiceContext.sessions,
    headline: `${projectedPole.driver} projects as the ${label.toLowerCase()} favourite`,
    leaderboard,
    statBlocks: [
      { label: "Top favourite", value: projectedPole.driver },
      { label: "Best-placed team", value: projectedPole.team },
      {
        label: "Input sessions",
        value: practiceContext.sessions.join(" / "),
      },
      {
        label: "Confidence",
        value: confidenceLabel(confidence),
      },
    ],
    notes: [
      "Uses practice classification, trap speed, and season-to-date qualifying priors.",
      "Latest practice sessions carry the heaviest weight in the projection.",
    ],
  };
}

function gridFromActualQualifying(bundle) {
  const classification = firstArtifact(bundle, "qualifying_classification");
  if (!classification || !(classification.rows || []).length) {
    return null;
  }
  return classification.rows.map((row) => ({
    driver: row.driver,
    team: row.team,
    position: toInt(row.position) || 20,
  }));
}

function gridFromPrediction(prediction) {
  if (!prediction) return null;
  return prediction.leaderboard.map((entry) => ({
    driver: entry.rawDriver,
    team: entry.team,
    position: entry.position,
  }));
}

function predictRace(weekend, priors, practiceContext, qualifyingGrid, label) {
  if (!qualifyingGrid || !qualifyingGrid.length) {
    return null;
  }
  const gridMap = new Map(qualifyingGrid.map((entry) => [entry.driver, entry]));
  const entries = [];
  for (const signal of practiceContext.signals.values()) {
    const grid = gridMap.get(signal.driver);
    const driverPrior = inversePositionScore(priors.driverRace.get(signal.driver), 20);
    const teamPrior = inversePositionScore(priors.teamRace.get(signal.team), 20);
    const gridScore = inversePositionScore(grid ? grid.position : 18, 20);
    const finalScore =
      0.4 * gridScore +
      0.2 * signal.practiceScore +
      0.15 * signal.longRunScore +
      0.15 * driverPrior +
      0.1 * teamPrior;
    entries.push({ signal, finalScore });
  }
  if (!entries.length) {
    return null;
  }
  entries.sort((left, right) => right.finalScore - left.finalScore);
  const hasActualQualifying = weekend.bundles.has("Qualifying");
  const confidence = Math.min(
    0.88,
    0.28 +
      practiceContext.sessions.length * 0.14 +
      (hasActualQualifying ? 0.18 : 0.08) +
      (priors.driverRace.size ? 0.08 : 0)
  );
  const leaderboard = entries.slice(0, 10).map((entry, index) =>
    buildPredictionEntry(index + 1, entry.signal, entry.finalScore)
  );
  const longRunLeader = [...practiceContext.signals.values()]
    .sort((left, right) => right.longRunLaps - left.longRunLaps)[0];
  return {
    sessionName: label,
    confidence,
    confidenceLabel: confidenceLabel(confidence),
    sourceSessions: practiceContext.sessions,
    headline: `${leaderboard[0].driver} leads the ${label.toLowerCase()} projection`,
    leaderboard,
    statBlocks: [
      { label: "Projected winner", value: leaderboard[0].driver },
      {
        label: "Projected podium",
        value: leaderboard.slice(0, 3).map((entry) => entry.shortName).join(" / "),
      },
      {
        label: "Long-run mileage",
        value: longRunLeader ? `${formatDriverName(longRunLeader.driver)} · ${longRunLeader.longRunLaps} laps` : "n/a",
      },
      { label: "Confidence", value: confidenceLabel(confidence) },
    ],
    notes: [
      hasActualQualifying
        ? "Starts from the actual qualifying order, then layers on practice pace and race priors."
        : "Uses the projected grid as the starting point and then layers on long-run work.",
      "Long-run mileage and season race form both push the result more heavily than trap speed alone.",
    ],
  };
}

function sessionSummary(sessionName, bundle) {
  if (!bundle) {
    return null;
  }
  if (sessionName.startsWith("Free Practice")) {
    return buildPracticeSummary(sessionName, bundle);
  }
  if (sessionName === "Qualifying" || sessionName === "Sprint Qualifying") {
    return buildQualifyingSummary(sessionName, bundle);
  }
  if (sessionName === "Race" || sessionName === "Sprint") {
    return buildRaceSummary(bundle) || buildQualifyingSummary(sessionName, bundle);
  }
  return buildSupportSummary(sessionName, bundle);
}

function buildOverview(weekend, actualSessions, predictions) {
  const isComplete = weekend.bundles.has("Race");
  const raceSummary = actualSessions.find((session) => session.name === "Race" && session.summary);
  const qualifyingSummary = actualSessions.find((session) => session.name === "Qualifying" && session.summary);
  const latestCompetitive = [...actualSessions]
    .filter((session) => session.isCompetitive && session.summary)
    .sort(
      (left, right) =>
        competitiveOrder(weekend.metadata.weekend_format).indexOf(left.name) -
        competitiveOrder(weekend.metadata.weekend_format).indexOf(right.name)
    )
    .slice(-1)[0];

  const nextSession = competitiveOrder(weekend.metadata.weekend_format).find(
    (name) => !weekend.bundles.has(name)
  );
  if (isComplete && raceSummary) {
    return {
      status: "Complete weekend",
      deck: `${raceSummary.summary.headline}. Pole came from ${qualifyingSummary ? qualifyingSummary.summary.leaderboard[0].driver : "the qualifying session"}, and the processed FIA timing set is fully available in the repo.`,
      statBlocks: raceSummary.summary.stats,
    };
  }
  return {
    status: "Incomplete weekend",
    deck: latestCompetitive
      ? `${latestCompetitive.summary.headline}. ${nextSession ? `${nextSession} is next, and the app is generating forward projections from the sessions already in the repo.` : "Predictions are generated from the currently processed sessions."}`
      : "This weekend has metadata and support material, but not enough session data to build a competitive picture yet.",
    statBlocks:
      predictions[0]?.statBlocks ||
      latestCompetitive?.summary.stats ||
      [{ label: "Available data", value: "Waiting for session outputs" }],
  };
}

function buildWeekendView(weekend, previousWeekends) {
  const actualSessions = SESSION_ORDER.map((sessionName) => {
    const bundle = weekend.bundles.get(sessionName) || null;
    const summary = sessionSummary(sessionName, bundle);
    return {
      name: sessionName,
      isCompetitive: competitiveOrder(weekend.metadata.weekend_format).includes(sessionName),
      status: bundle ? "complete" : "missing",
      summary,
    };
  }).filter((session) => session.summary || session.status === "complete");

  const priors = buildPriors(previousWeekends);
  const practiceContext = collectPracticeSignals(weekend);
  const predictions = [];

  const missingCompetitive = competitiveOrder(weekend.metadata.weekend_format).filter(
    (name) => !weekend.bundles.has(name)
  );

  let qualifyingProjection = null;
  if (missingCompetitive.includes("Sprint Qualifying")) {
    qualifyingProjection = predictQualifying(weekend, priors, practiceContext, "Sprint Qualifying");
    if (qualifyingProjection) predictions.push(qualifyingProjection);
  }
  if (missingCompetitive.includes("Qualifying")) {
    qualifyingProjection = predictQualifying(weekend, priors, practiceContext, "Qualifying");
    if (qualifyingProjection) predictions.push(qualifyingProjection);
  }

  if (missingCompetitive.includes("Sprint")) {
    const sprintGrid =
      gridFromActualQualifying(weekend.bundles.get("Sprint Qualifying")) ||
      gridFromPrediction(
        predictions.find((prediction) => prediction.sessionName === "Sprint Qualifying")
      );
    const sprintProjection = predictRace(
      weekend,
      priors,
      practiceContext,
      sprintGrid,
      "Sprint"
    );
    if (sprintProjection) predictions.push(sprintProjection);
  }

  if (missingCompetitive.includes("Race")) {
    const raceGrid =
      gridFromActualQualifying(weekend.bundles.get("Qualifying")) ||
      gridFromPrediction(
        predictions.find((prediction) => prediction.sessionName === "Qualifying") ||
          qualifyingProjection
      );
    const raceProjection = predictRace(weekend, priors, practiceContext, raceGrid, "Race");
    if (raceProjection) predictions.push(raceProjection);
  }

  const overview = buildOverview(weekend, actualSessions, predictions);
  const eventSlug = slugify(weekend.metadata.event_name || weekend.metadata.folder_name || "");
  const calendarHint = weekend.calendarHint || null;
  return {
    id: eventSlug || slugify(weekend.metadata.folder_name || ""),
    folderName: weekend.metadata.folder_name,
    round: weekend.metadata.round,
    eventName: weekend.metadata.event_name,
    circuit: weekend.metadata.circuit || calendarHint?.venue || "",
    country: weekend.metadata.country || "",
    weekendFormat: weekend.metadata.weekend_format,
    raceDate: calendarHint?.date || null,
    syncStatus: weekend.bundles.has("Race") ? "complete" : "live",
    overview,
    sessions: actualSessions,
    predictions,
    supportingMaterial: weekend.metadata.supporting_material || [],
  };
}

function buildSeasonData(rootDir = ROOT) {
  const calendarIndex = loadCalendarIndex();
  const weekendFolders = fs
    .readdirSync(path.join(rootDir, "Sources"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && /^\d{2} - 2026 /.test(entry.name))
    .map((entry) => path.join(rootDir, "Sources", entry.name))
    .map((weekendDir) => buildWeekendRaw(weekendDir, calendarIndex))
    .filter(Boolean)
    .sort((left, right) => (left.metadata.round || 0) - (right.metadata.round || 0));

  const weekends = weekendFolders.map((weekend, index) =>
    buildWeekendView(
      weekend,
      weekendFolders.filter((candidate) => (candidate.metadata.round || 0) < (weekend.metadata.round || 0))
    )
  );

  return {
    generatedAt: new Date().toISOString(),
    season: 2026,
    weekendCount: weekends.length,
    weekends,
  };
}

module.exports = {
  buildSeasonData,
};
