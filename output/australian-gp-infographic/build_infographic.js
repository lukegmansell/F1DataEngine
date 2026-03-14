const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const PptxGenJS = require("pptxgenjs");
const {
  warnIfSlideHasOverlaps,
  warnIfSlideElementsOutOfBounds,
} = require("./pptxgenjs_helpers/layout");

const ROOT = path.resolve(__dirname, "..", "..");
const WEEKEND_DIR = path.join(ROOT, "Sources", "01 - 2026 Australian GP");
const RACE_DIR = path.join(WEEKEND_DIR, "Race", "Processed");

function readJson(...parts) {
  return JSON.parse(fs.readFileSync(path.join(...parts), "utf8"));
}

function hexToRgb(hex) {
  const value = hex.replace("#", "");
  const normalized =
    value.length === 3
      ? value
          .split("")
          .map((char) => char + char)
          .join("")
      : value;
  return {
    r: parseInt(normalized.slice(0, 2), 16),
    g: parseInt(normalized.slice(2, 4), 16),
    b: parseInt(normalized.slice(4, 6), 16),
  };
}

function rgba(hex, alpha) {
  const { r, g, b } = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function fillWithOpacity(hex, opacity) {
  return `fill="${svgColor(hex)}" fill-opacity="${opacity}"`;
}

function svgColor(color) {
  return color.startsWith("#") ? color : `#${color}`;
}

function cleanDriverName(name) {
  const parts = name.split(" ");
  if (parts.length < 2) return name;
  const surname = parts[parts.length - 1];
  return `${parts[0]} ${surname.charAt(0)}${surname.slice(1).toLowerCase()}`;
}

function parseGapSeconds(gap) {
  if (!gap || gap.includes("LAP")) return null;
  return Number.parseFloat(gap);
}

function secondsFromRaceTime(raceTime) {
  const [hours, minutes, seconds] = raceTime.split(":");
  return Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds);
}

function classifyStrategy(stints) {
  const stopCount = Math.max(stints.length - 1, 0);
  if (stopCount === 1) return "One-stop";
  if (stopCount === 2) return "Two-stop";
  return `${stopCount}-stop`;
}

function writeSvgPngPair(name, svg) {
  const assetsDir = path.join(__dirname, "generated");
  fs.mkdirSync(assetsDir, { recursive: true });
  const svgPath = path.join(assetsDir, `${name}.svg`);
  const pngPath = path.join(assetsDir, `${name}.png`);
  fs.writeFileSync(svgPath, svg, "utf8");
  execFileSync("sips", ["-s", "format", "png", svgPath, "--out", pngPath], {
    stdio: "ignore",
  });
  return pngPath;
}

const metadata = readJson(WEEKEND_DIR, "Weekend", "metadata.json");
const classification = readJson(
  RACE_DIR,
  "2026_01_aus_f1_r0_timing_raceprovisionalclassification_v01_normalized.json"
).rows;
const fastestLaps = readJson(
  RACE_DIR,
  "2026_01_aus_f1_r0_timing_racefastestlaps_v01_normalized.json"
).rows;
const pitStops = readJson(
  RACE_DIR,
  "2026_01_aus_f1_r0_timing_racepitstopsummary_v01_normalized.json"
).rows;
const onTrack = readJson(
  RACE_DIR,
  "2026_01_aus_f1_r0_timing_raceontrackanalysis_v01_normalized.json"
).rows;
const speeds = readJson(
  RACE_DIR,
  "2026_01_aus_f1_r0_timing_racemaximumspeeds_v01_normalized.json"
).rows;
const weather = readJson(
  RACE_DIR,
  "2026_01_aus_f1_r0_timing_raceweatherreport_v01_normalized.json"
);

const colors = {
  bg: "08141F",
  panel: "102233",
  panelAlt: "153046",
  line: "2A506B",
  text: "F5F7FA",
  muted: "9EB8CB",
  accent: "4FD1C5",
  accent2: "F59E0B",
  accent3: "F87171",
  mercedes: "00D2BE",
  ferrari: "DC0000",
  mclaren: "FF8700",
  redbull: "1E5BC6",
  haas: "B6BABD",
  rb: "6692FF",
  audi: "7A7A7A",
};

const teamColors = {
  "Mercedes-AMG PETRONAS F1 Team": colors.mercedes,
  "Scuderia Ferrari HP": colors.ferrari,
  "McLaren Mastercard F1 Team": colors.mclaren,
  "Oracle Red Bull Racing": colors.redbull,
  "TGR Haas F1 Team": colors.haas,
  "Visa Cash App Racing Bulls F1 Team": colors.rb,
  "Audi Revolut F1 Team": colors.audi,
};

const topFinishers = classification.slice(0, 6).map((row) => ({
  ...row,
  cleanDriver: cleanDriverName(row.driver),
  gapSeconds: parseGapSeconds(row.gap),
  teamColor: teamColors[row.team] || colors.accent,
}));

const podium = topFinishers.slice(0, 3);
const winner = podium[0];
const podiumMargin =
  parseGapSeconds(podium[2].gap) - parseGapSeconds(podium[1].gap);

const fastestLapWinner = fastestLaps[0];
const cleanFastestLapDriver = cleanDriverName(fastestLapWinner.driver);

const validPitStops = pitStops
  .filter((row) => !row.stop_duration.includes(":"))
  .sort((a, b) => Number.parseFloat(a.stop_duration) - Number.parseFloat(b.stop_duration));
const fastestPit = validPitStops[0];

const stintMap = new Map();
for (const stint of onTrack) {
  const current = stintMap.get(stint.driver) || [];
  current.push(Number(stint.laps));
  stintMap.set(stint.driver, current);
}

const strategyRows = topFinishers.map((row) => {
  const stints = stintMap.get(row.driver) || [];
  return {
    driver: row.cleanDriver,
    stints,
    strategy: classifyStrategy(stints),
    teamColor: row.teamColor,
  };
});

const speedLeaders = ["speed_trap", "finish_line", "intermediate_1", "intermediate_2"]
  .map((point) => speeds.find((row) => row.measurement_point === point && row.rank === "1"))
  .filter(Boolean)
  .map((row) => ({
    label:
      row.measurement_point === "speed_trap"
        ? "Trap"
        : row.measurement_point === "finish_line"
        ? "Finish"
        : row.measurement_point === "intermediate_1"
        ? "Int 1"
        : "Int 2",
    driver: row.driver,
    speed: row.speed_kmh,
  }));

const topSixChartPath = writeSvgPngPair("top-six", buildTopSixSvg(topFinishers));
const strategyChartPath = writeSvgPngPair("strategy-shape", buildStrategySvg(strategyRows));
const speedChartPath = writeSvgPngPair("speed-leaders", buildSpeedSvg(speedLeaders));

function buildTopSixSvg(rows, opts = {}) {
  const width = opts.width || 680;
  const height = opts.height || 370;
  const maxGap = Math.max(...rows.map((row) => row.gapSeconds || 0), 1);
  const barLeft = 330;
  const barMaxWidth = 300;
  const rowHeight = 48;
  const top = 46;
  const rankRadius = 18;

  const lines = rows
    .map((row, index) => {
      const y = top + index * rowHeight;
      const barWidth =
        row.gapSeconds === null
          ? 16
          : Math.max(32, (row.gapSeconds / maxGap) * barMaxWidth);
      const gapLabel = row.position === "1" ? "Winner" : `+${row.gapSeconds.toFixed(3)}s`;
      const teamColor = svgColor(row.teamColor);
      return `
        <g transform="translate(0 ${y})">
          <circle cx="24" cy="16" r="${rankRadius}" ${fillWithOpacity(teamColor, 0.18)} stroke="${teamColor}" stroke-width="2"/>
          <text x="24" y="22" text-anchor="middle" font-size="16" font-weight="700" fill="#F5F7FA">${row.position}</text>
          <text x="58" y="14" font-size="20" font-weight="700" fill="#F5F7FA">${row.cleanDriver}</text>
          <text x="58" y="34" font-size="11" fill="#9EB8CB">${row.team}</text>
          <rect x="${barLeft}" y="2" width="${barMaxWidth}" height="28" rx="14" ${fillWithOpacity("#FFFFFF", 0.08)}/>
          <rect x="${barLeft}" y="2" width="${barWidth}" height="28" rx="14" fill="${teamColor}"/>
          <text x="${barLeft + Math.min(barWidth + 10, barMaxWidth - 4)}" y="21" font-size="13" font-weight="700" fill="#F5F7FA">${gapLabel}</text>
        </g>
      `;
    })
    .join("");

  return `
    <svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
      <rect width="${width}" height="${height}" rx="26" fill="#102233"/>
      <text x="28" y="34" font-size="18" font-weight="700" fill="#F5F7FA">Top six finishers</text>
      ${lines}
    </svg>
  `;
}

function buildStrategySvg(rows, opts = {}) {
  const width = opts.width || 680;
  const height = opts.height || 260;
  const maxLaps = 58;
  const rowHeight = 36;
  const left = 150;
  const top = 46;
  const scale = 470 / maxLaps;
  const rowsSvg = rows
    .map((row, index) => {
      const y = top + index * rowHeight;
      let x = left;
      const stintRects = row.stints
        .map((laps, stintIndex) => {
          const widthPx = laps * scale;
          const teamColor = svgColor(row.teamColor);
          const rect = `
            <rect x="${x}" y="${y}" width="${widthPx}" height="16" rx="8" ${stintIndex === 0 ? fillWithOpacity(teamColor, 0.68) : `fill="${teamColor}"`}/>
          `;
          x += widthPx + 4;
          return rect;
        })
        .join("");
      return `
        <g>
          <text x="24" y="${y + 13}" font-size="13" font-weight="700" fill="#F5F7FA">${row.driver}</text>
          <text x="24" y="${y + 28}" font-size="10.5" fill="#9EB8CB">${row.strategy}</text>
          ${stintRects}
        </g>
      `;
    })
    .join("");

  const guideLabels = [0, 10, 20, 30, 40, 50, 58]
    .map((lap) => {
      const x = left + lap * scale;
      return `
        <line x1="${x}" y1="34" x2="${x}" y2="${height - 20}" stroke="#FFFFFF" stroke-opacity="0.08" stroke-width="1"/>
        <text x="${x}" y="24" text-anchor="middle" font-size="10" fill="#9EB8CB">${lap}</text>
      `;
    })
    .join("");

  return `
    <svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
      <rect width="${width}" height="${height}" rx="26" fill="#102233"/>
      <text x="24" y="24" font-size="18" font-weight="700" fill="#F5F7FA">Strategy shape</text>
      ${guideLabels}
      ${rowsSvg}
    </svg>
  `;
}

function buildSpeedSvg(rows, opts = {}) {
  const width = opts.width || 330;
  const height = opts.height || 260;
  const maxSpeed = Math.max(...rows.map((row) => Number.parseFloat(row.speed)));
  const barWidth = 42;
  const gap = 28;
  const left = 32;
  const top = 48;
  const maxBarHeight = 132;
  const svgRows = rows
    .map((row, index) => {
      const x = left + index * (barWidth + gap);
      const barHeight = (Number.parseFloat(row.speed) / maxSpeed) * maxBarHeight;
      const y = top + (maxBarHeight - barHeight);
      return `
        <g>
          <rect x="${x}" y="${y}" width="${barWidth}" height="${barHeight}" rx="14" fill="${index % 2 === 0 ? "#4FD1C5" : "#F59E0B"}"/>
          <text x="${x + barWidth / 2}" y="${top + maxBarHeight + 18}" text-anchor="middle" font-size="11" font-weight="700" fill="#F5F7FA">${row.label}</text>
          <text x="${x + barWidth / 2}" y="${top + maxBarHeight + 34}" text-anchor="middle" font-size="9.5" fill="#9EB8CB">${row.driver}</text>
          <text x="${x + barWidth / 2}" y="${y - 8}" text-anchor="middle" font-size="12" font-weight="700" fill="#F5F7FA">${row.speed}</text>
        </g>
      `;
    })
    .join("");

  return `
    <svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
      <rect width="${width}" height="${height}" rx="26" fill="#153046"/>
      <text x="22" y="26" font-size="18" font-weight="700" fill="#F5F7FA">Speed leaders</text>
      ${svgRows}
    </svg>
  `;
}

const pptx = new PptxGenJS();
pptx.layout = "LAYOUT_WIDE";
pptx.author = "OpenAI Codex";
pptx.company = "OpenAI";
pptx.subject = "2026 Australian Grand Prix infographic";
pptx.title = "2026 Australian Grand Prix";
pptx.lang = "en-GB";
pptx.theme = {
  headFontFace: "Aptos Display",
  bodyFontFace: "Aptos",
  lang: "en-GB",
};

const slide = pptx.addSlide();
slide.background = { color: colors.bg };

slide.addShape(pptx.ShapeType.rect, {
  x: 0,
  y: 0,
  w: 13.333,
  h: 7.5,
  fill: { color: colors.bg },
  line: { color: colors.bg, transparency: 100 },
});

slide.addText("2026 AUSTRALIAN GRAND PRIX", {
  x: 0.5,
  y: 0.28,
  w: 4.1,
  h: 0.18,
  fontFace: "Aptos",
  fontSize: 10,
  bold: true,
  color: colors.accent,
  charSpace: 1.2,
});

slide.addText("Mercedes opens 2026 with a Melbourne one-two", {
  x: 0.5,
  y: 0.52,
  w: 6.95,
  h: 0.42,
  fontFace: "Aptos Display",
  fontSize: 22,
  bold: true,
  color: colors.text,
});

slide.addText(
  `${metadata.circuit} | Round ${metadata.round} | Race distance 58 laps | Warm, dry race day`,
  {
    x: 0.5,
    y: 1.01,
    w: 5.4,
    h: 0.2,
    fontFace: "Aptos",
    fontSize: 10.5,
    color: colors.muted,
  }
);

const summaryText = [
  `${winner.cleanDriver} converted track position and a clean one-stop into victory in ${winner.race_time}.`,
  `Mercedes locked out the top two with Kimi Antonelli ${podium[1].gap} seconds back, while Ferrari finished P3-P4.`,
  `${cleanFastestLapDriver} set fastest lap in ${fastestLapWinner.lap_time} but still came home P6.`,
].join(" ");

slide.addText(summaryText, {
  x: 7.55,
  y: 0.56,
  w: 5.0,
  h: 0.72,
  fontFace: "Aptos",
  fontSize: 12,
  color: colors.text,
  breakLine: false,
  margin: 0,
});

const heroCards = [
  {
    label: "Winner",
    value: winner.cleanDriver,
    detail: `${winner.team} | ${winner.race_time}`,
    color: colors.mercedes,
  },
  {
    label: "Fastest lap",
    value: cleanFastestLapDriver,
    detail: `${fastestLapWinner.lap_time} on lap ${fastestLapWinner.on_lap}`,
    color: colors.redbull,
  },
  {
    label: "Quickest stop",
    value: cleanDriverName(fastestPit.driver),
    detail: `${fastestPit.stop_duration}s on lap ${fastestPit.lap}`,
    color: colors.accent2,
  },
  {
    label: "Podium spread",
    value: `${podium[2].gap}s`,
    detail: `P1 to P3 gap at flag`,
    color: colors.accent3,
  },
];

heroCards.forEach((card, index) => {
  const x = 0.5 + index * 3.18;
  slide.addShape(pptx.ShapeType.roundRect, {
    x,
    y: 1.42,
    w: 2.85,
    h: 0.95,
    rectRadius: 0.08,
    fill: { color: colors.panelAlt },
    line: { color: card.color, width: 1.2 },
  });
  slide.addText(card.label.toUpperCase(), {
    x: x + 0.16,
    y: 1.57,
    w: 1.4,
    h: 0.18,
    fontFace: "Aptos",
    fontSize: 8.5,
    bold: true,
    color: card.color,
    charSpace: 0.8,
  });
  slide.addText(card.value, {
    x: x + 0.16,
    y: 1.78,
    w: 2.45,
    h: 0.23,
    fontFace: "Aptos Display",
    fontSize: 15,
    bold: true,
    color: colors.text,
  });
  slide.addText(card.detail, {
    x: x + 0.16,
    y: 2.05,
    w: 2.45,
    h: 0.18,
    fontFace: "Aptos",
    fontSize: 8.8,
    color: colors.muted,
  });
});

slide.addImage({
  path: topSixChartPath,
  x: 0.5,
  y: 2.52,
  w: 6.45,
  h: 2.7,
});

slide.addImage({
  path: strategyChartPath,
  x: 0.5,
  y: 5.38,
  w: 6.45,
  h: 1.45,
});

slide.addImage({
  path: speedChartPath,
  x: 7.25,
  y: 2.52,
  w: 2.95,
  h: 2.35,
});

slide.addShape(pptx.ShapeType.roundRect, {
  x: 10.4,
  y: 2.52,
  w: 2.45,
  h: 2.35,
  rectRadius: 0.08,
  fill: { color: colors.panelAlt },
  line: { color: colors.line, width: 1 },
});

slide.addText("Race conditions", {
  x: 10.62,
  y: 2.7,
  w: 1.8,
  h: 0.22,
  fontFace: "Aptos Display",
  fontSize: 16,
  bold: true,
  color: colors.text,
});

[
  [`Air`, `${weather.air_temp_min_c}-${weather.air_temp_max_c} C`],
  [`Track`, `${weather.track_temp_min_c}-${weather.track_temp_max_c} C`],
  [`Humidity`, `${weather.humidity_min_pct}-${weather.humidity_max_pct}%`],
  [`Wind`, `${weather.wind_speed_min_ms}-${weather.wind_speed_max_ms} m/s`],
].forEach(([label, value], index) => {
  const y = 3.06 + index * 0.4;
  slide.addText(label, {
    x: 10.62,
    y,
    w: 0.72,
    h: 0.16,
    fontFace: "Aptos",
    fontSize: 9,
    color: colors.muted,
    bold: true,
  });
  slide.addText(value, {
    x: 11.35,
    y: y - 0.02,
    w: 1.08,
    h: 0.18,
    fontFace: "Aptos",
    fontSize: 11,
    color: colors.text,
  });
});

slide.addShape(pptx.ShapeType.roundRect, {
  x: 7.25,
  y: 5.08,
  w: 5.6,
  h: 1.95,
  rectRadius: 0.08,
  fill: { color: colors.panel },
  line: { color: colors.line, width: 1 },
});

slide.addText("What defined the race", {
  x: 7.48,
  y: 5.26,
  w: 2.6,
  h: 0.22,
  fontFace: "Aptos Display",
  fontSize: 16,
  bold: true,
  color: colors.text,
});

const bulletPoints = [
  "Mercedes ran the cleanest front-running race: Russell and Antonelli both won from a one-stop profile of 12 plus 47 laps.",
  "Ferrari stretched the first stint much longer, with Leclerc going 25 laps and Hamilton 28 before their only stops.",
  "Norris and Verstappen were the two-stop outliers in the lead group, but neither could recover the time needed to challenge the podium.",
];

slide.addText(
  bulletPoints.map((text) => ({
    text,
    options: { bullet: { indent: 12 } },
  })),
  {
    x: 7.48,
    y: 5.6,
    w: 5.05,
    h: 1.12,
    fontFace: "Aptos",
    fontSize: 10.5,
    color: colors.text,
    breakLine: true,
    margin: 0,
    paraSpaceAfterPt: 5,
  }
);

slide.addText("Source: FIA event timing documents processed in this repository", {
  x: 0.5,
  y: 7.15,
  w: 4.3,
  h: 0.18,
  fontFace: "Aptos",
  fontSize: 8.5,
  color: colors.muted,
});

warnIfSlideHasOverlaps(slide, pptx);
warnIfSlideElementsOutOfBounds(slide, pptx);

async function main() {
  const outPath = path.join(__dirname, "2026-australian-gp-infographic.pptx");
  await pptx.writeFile({ fileName: outPath });
  console.log(`Wrote ${outPath}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
