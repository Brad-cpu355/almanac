# Home Assistant smart plug monitoring

The first device is the Main PC (`main-pc`), not the separate PC/screens
inventory estimates. Nothing can switch the plug on or off. Data flows out
of Home Assistant; its local web server never needs to be publicly exposed.

## Dev-only setup

Apply the additive schema before deploying the Worker, only to the preview DB:
```powershell
npx wrangler d1 execute almanac-preview-db --remote --config wrangler.dev.toml --file migrations/energy/0001_smart_plug.sql
npx wrangler secret put SMART_PLUG_INGEST_TOKEN --config wrangler.dev.toml
npx wrangler deploy --config wrangler.dev.toml
```
Generate a random secret of at least 32 characters locally. Never commit or
send it in chat. The ingestion route fails closed until configured.
Create a Cloudflare Access service-auth application/policy for the exact
`/api/smart-plug-ingest` path and issue a dedicated service token, or use an
existing narrowly scoped service token. Do not bypass Access for all of
Almanac or change the existing household access policy. The ingestion route
also independently validates the Worker bearer token; it does not accept
an owner from Home Assistant.

## HA setup

The Smart Life total-energy entity initially read zero. Until validated,
use Home Assistant's local power integration helper rather than subtracting
unreliable raw Tuya totals. It integrates locally using the reported wattage
and sends just the cumulative kWh at quarter-hour boundaries. Estimated
energy can be less accurate if the plug reports infrequently; units must
be W and kWh. Verify that HA's integral increases against Smart Life before
starting real collection. The four discovered entities are:

- `sensor.cleverio_socket_pc_power`
- `sensor.cleverio_socket_pc_total_energy`
- `sensor.cleverio_socket_pc_current`
- `sensor.cleverio_socket_pc_voltage`

Merge the following into the existing configuration.yaml sections (do not
replace the entire file). Configure the HA secrets in secrets.yaml and
keep the files private. Use the actual dev URL and Access service token
values, not placeholders. If Access isn't in front of this exact route,
the two CF-Access headers aren't needed, though the bearer token is always
required.

```yaml
sensor:
  - platform: integration
    source: sensor.cleverio_socket_pc_power
    name: PC Energy Monitor
    unique_id: main_pc_integrated_energy
    unit_prefix: k
    unit_time: h
    method: left
    round: 6
    max_sub_interval:
      minutes: 5

rest_command:
  home_energy_smart_plug:
    url: !secret home_energy_ingest_url
    method: POST
    headers:
      Authorization: !secret home_energy_ingest_authorization
      CF-Access-Client-Id: !secret home_energy_access_client_id
      CF-Access-Client-Secret: !secret home_energy_access_client_secret
    content_type: application/json
    payload: "{{ payload }}"
    timeout: 30
```

Secrets example:
```yaml
home_energy_ingest_url: "https://almanac-dev.brad11man.workers.dev/api/smart-plug-ingest"
home_energy_ingest_authorization: "Bearer REPLACE_WITH_YOUR_RANDOM_WORKER_SECRET"
home_energy_access_client_id: "REPLACE_WITH_ACCESS_CLIENT_ID"
home_energy_access_client_secret: "REPLACE_WITH_ACCESS_CLIENT_SECRET"
```

Check configuration and restart Home Assistant. Look up the generated
entity ID (typically sensor.pc_energy_monitor) under Developer Tools →
States. Verify its unit is kWh and change the automation below if needed.
Create a new automation in the HA UI and use Edit in YAML:

```yaml
alias: Home Energy - report smart plugs
triggers:
  - trigger: time_pattern
    minutes: "/15"
    seconds: "10"
actions:
  - action: rest_command.home_energy_smart_plug
    data:
      payload: >-
        {% set meter = states('sensor.pc_energy_monitor') %}
        {% set power = states('sensor.cleverio_socket_pc_power') %}
        {% set current = states('sensor.cleverio_socket_pc_current') %}
        {% set voltage = states('sensor.cleverio_socket_pc_voltage') %}
        {{ {"timestamp": ((as_timestamp(now()) // 900) * 900000) | int,
            "readings": [{"device": "main-pc", "label": "Main PC",
              "source": "integrated",
              "counter": meter | float if is_number(meter) and is_number(power) else none,
              "power": power | float if is_number(power) else none,
              "current": current | float if is_number(current) else none,
              "voltage": voltage | float if is_number(voltage) else none}]} | to_json }}
mode: single
```

First interval establishes a baseline. Wait until two consecutive scheduled
reports have arrived. See Home Energy → Usage analysis → Smart plug
consumption and click Refresh. For additional plugs, create an integration
helper per power sensor and add a uniquely named object to readings. Keep
each object's `device` identifier stable as the physical plug's identity,
even when it is moved to another appliance. Each plug appears automatically
in Home Energy when its first report is accepted.
No application code changes are required. Under Smart plug consumption → Manage smart plugs, you can register the stable ID and display name before the first report, verify the last reporting time and rename the physical plug. Assign the registered plug to an appliance before collecting consumption. Use that stable ID in Home Assistant's reading payload; the name in the payload cannot overwrite the saved plug name.

## Assigning appliances

Open Usage analysis → Smart plug consumption → Connected appliance. Select
a physical smart plug and select an existing appliance, create an appliance
with a new name, or choose Unassigned while moving the plug. Save the
assignment when the connected equipment changes. A quarter-hour spanning
the change is recorded as a gap; each subsequent complete interval is
attributed to the new appliance. Existing readings remain associated with
their original appliance, including when a previously monitored appliance
is selected again. An appliance can be assigned to one plug at a time.

For a combined measurement such as a PC and two monitors, create an appliance
named PC + monitors so the original PC history remains independently visible.
Only import a completed Smart Life day when the total corresponds to the
selected appliance for the whole day.

If verified reliable, use the actual cumulative meter sensor and set
source to "meter"; the transition is treated as unknown, not as a delta.

## History and costs

Import the exact Smart Life full-day kWh totals on Usage analysis → Smart
plug consumption → Import completed day. Select Main PC. For the day
that collection starts, wait until the following day and import the
complete Smart Life daily total if desired. This replaces the automatic
total for that day in reports, avoiding overlap. Existing automatic
samples remain for audit. No guessed readings are seeded.

The daily summary survives after 90 days of interval detail. Repeated
quarter-hour submissions do not add consumption. Missing or reset counter
intervals are unknown; no energy is invented. A missing price leaves cost
unavailable for that interval. Cost is matched to the SE4 spot interval
plus VAT and the configured per-kWh charges; an imported full day's cost
uses the unweighted daily average and is an estimate. Fixed and demand
charges are excluded. Local dates follow Europe/Stockholm including
23/25-hour days. Whole-house energy bills and estimates are unchanged.

Production must be separately approved, migrate the production DB, use
its own secret and Access service token, and switch the HA URL only after
testing. Import completed days into production separately; dev data is
not copied automatically.
