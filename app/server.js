const express = require("express");
const path = require("path");

const { buildSeasonData } = require("./lib/season-data");
const { runLatestSync } = require("./lib/sync-latest");

const app = express();
const PORT = Number.parseInt(process.env.PORT || "4173", 10);
const ROOT = path.resolve(__dirname, "..");
const PUBLIC_DIR = path.join(__dirname, "public");

app.use(express.json());
app.use(express.static(PUBLIC_DIR));

app.get("/api/season-data", (_req, res) => {
  try {
    res.json(buildSeasonData(ROOT));
  } catch (error) {
    res.status(500).json({
      error: error.message,
    });
  }
});

app.post("/api/sync/latest", async (req, res) => {
  try {
    const result = await runLatestSync(ROOT, {
      dryRun: Boolean(req.body && req.body.dryRun),
    });
    const data = buildSeasonData(ROOT);
    res.json({
      ok: true,
      result,
      data,
      targetWeekendId: result.target_weekend
        ? String(result.target_weekend.event_name || "")
            .toLowerCase()
            .replace(/&/g, "and")
            .replace(/[^a-z0-9]+/g, "-")
            .replace(/^-|-$/g, "")
        : null,
    });
  } catch (error) {
    res.status(500).json({
      ok: false,
      error: error.message,
      stdout: error.stdout || "",
      stderr: error.stderr || "",
    });
  }
});

app.get("*", (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, "index.html"));
});

app.listen(PORT, () => {
  console.log(`F1 weekend insights app running on http://localhost:${PORT}`);
});
