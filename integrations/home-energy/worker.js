export default {
  async fetch(request, env) {
    if (new URL(request.url).pathname === "/api/energy-usage-device") {
      // Almanac verifies the registered PC signature before reading or writing energy data.
      return env.ALMANAC_ENERGY.fetch(request);
    }
    return env.ASSETS.fetch(request);
  }
};
