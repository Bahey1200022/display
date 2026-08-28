# MQTT IMU/GPS Coach Dashboard

A local Node.js relay + single-page dashboard for viewing live IMU/GPS data
published over MQTT. It has three views:

- **Dashboard** — live accelerometer/gyroscope charts and GPS map per device.
- **Coach View** — a schematic (always-horizontal) field map with football/rugby
  pitch markings, live player positions colored by walk/run/sprint state, jersey
  numbers, per-player stats (speed, distance covered), session recording to CSV,
  and per-player heatmaps.
- **Settings** — assign player names/numbers/positions, pick the field's 4
  corners (typed or clicked on a map), and clear saved settings.

## Requirements

- [Node.js](https://nodejs.org/) 18 or newer
- Network access to an MQTT broker publishing the IMU/GPS data
- A modern browser (uses the CSS `color-mix()` function — recent Chrome, Safari,
  Firefox, or Edge)

## Setup

1. Install dependencies:

   ```bash
   npm install
   ```

2. Create your local environment file from the template and fill in your
   broker's credentials:

   ```bash
   cp .env.example .env
   ```

   | Variable        | Description                                             | Default |
   |-----------------|----------------------------------------------------------|---------|
   | `MQTT_HOST`     | MQTT broker hostname                                     | —       |
   | `MQTT_PORT`     | MQTT broker port                                         | `1883`  |
   | `MQTT_USERNAME` | MQTT username                                             | —       |
   | `MQTT_PASSWORD` | MQTT password                                             | —       |
   | `MQTT_TOPIC`    | Topic to subscribe to (supports MQTT wildcards, e.g. `+`) | —       |
   | `PORT`          | Platform-provided port (used first if set, e.g. on a PaaS)| —       |
   | `HTTP_PORT`     | Port for the dashboard's HTTP/WebSocket server            | `8787`  |

   `.env` is gitignored — never commit real credentials.

## Run

```bash
npm start
```

This starts the relay server, connects to the MQTT broker, and serves the
dashboard. Open the URL it prints (defaults to **http://localhost:8787**) in
your browser.

The server relays every MQTT message to connected browsers over a WebSocket
at `/ws`, so any number of browser tabs can watch the same live feed.

## Project structure

```
server.js        Relay server: MQTT subscriber + static file server + WebSocket broadcast
public/index.html  The dashboard (Dashboard / Coach View / Settings tabs)
public/logo.png     Header logo
.env.example        Template for required environment variables
```

## Notes

- Player names, numbers, positions, terrain corners, and the field-sport
  selection are saved in the browser's `localStorage`, per browser/device —
  they aren't shared across machines or persisted server-side.
- CSV recordings and heatmaps are built from data received during the current
  browser session; reloading the page clears them (settings above are the
  exception, since those persist in `localStorage`).
