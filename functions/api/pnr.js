export async function onRequestGet(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const pnr = (url.searchParams.get("pnr") || "").replace(/\D/g, "");

  const corsHeaders = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Content-Type": "application/json",
  };

  if (request.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  if (pnr.length !== 10) {
    return new Response(
      JSON.stringify({ success: false, error: "Please enter a valid 10-digit PNR number." }),
      { status: 400, headers: corsHeaders }
    );
  }

  const rapidApiKey = env.RAPIDAPI_KEY;
  if (!rapidApiKey) {
    return new Response(
      JSON.stringify({ success: false, error: "RAPIDAPI_KEY is not configured in Cloudflare." }),
      { status: 500, headers: corsHeaders }
    );
  }

  function normalizeBiplab(raw) {
    return {
      pnr: raw.pnr || pnr,
      trainNumber: raw.train_no || "",
      trainName: raw.train_name || "",
      journeyDate: raw.doj || "",
      source: raw.from || "",
      destination: raw.to || "",
      boardingPoint: raw.from || "",
      class: raw.class || "",
      chartPrepared: Boolean(raw.chart_prepared),
      departureTime: raw.departure_time || "",
      arrivalTime: raw.arrival_time || "",
      duration: raw.duration || "",
      fare: raw.fare || "",
      ratings: null,
      hasPantry: null,
      passengers: (raw.passengers || []).map((p, i) => ({
        number: p.Number || i + 1,
        bookingStatus: (p.BookingStatus || "").replace(/\s+/g, " ").trim(),
        currentStatus: (p.CurrentStatus || "").replace(/\s+/g, " ").trim(),
        coach: p.Coach || "",
        berth: p.Berth || "",
        prediction: p.Prediction || null,
        confirmStatus: p.ConfirmTktStatus || null,
      })),
    };
  }

  function normalizePrayan(d) {
    return {
      pnr: d.pnr || pnr,
      trainNumber: d.trainNumber || "",
      trainName: d.trainName || "",
      journeyDate: d.journeyDate || "",
      source: d.source || "",
      destination: d.destination || "",
      boardingPoint: d.boardingPoint || d.source || "",
      class: d.class || "",
      chartPrepared: Boolean(d.chartPrepared),
      departureTime: d.departureTime || "",
      arrivalTime: d.arrivalTime || "",
      duration: d.duration || "",
      fare: d.fare?.ticketFare || "",
      ratings: d.ratings || null,
      hasPantry: d.hasPantry ?? null,
      passengers: (d.passengers || []).map((p, i) => ({
        number: p.number || i + 1,
        bookingStatus: (p.bookingStatus || "").replace(/\s+/g, " ").trim(),
        currentStatus: (p.currentStatus || "").replace(/\s+/g, " ").trim(),
        coach: p.coach && p.coach !== "N/A" ? p.coach : "",
        berth: p.berth || "",
        prediction: null,
        confirmStatus: null,
      })),
    };
  }

  const errors = [];

  // 1. Primary: Biplab Das (built-in confirmation prediction)
  try {
    const host1 = env.RAPIDAPI_HOST_1 || "indian-railway-pnr-status1.p.rapidapi.com";
    const path1 = env.RAPIDAPI_PATH_1 || `/pnr-status?pnr=${pnr}`;
    const res1 = await fetch(`https://${host1}${path1}`, {
      headers: {
        "x-rapidapi-key": rapidApiKey,
        "x-rapidapi-host": host1,
        Accept: "application/json",
      },
    });
    if (res1.ok) {
      const json1 = await res1.json();
      if (json1 && json1.success && json1.passengers) {
        return new Response(
          JSON.stringify({
            success: true,
            provider: "indian-railway-pnr-status1",
            data: normalizeBiplab(json1),
          }),
          {
            status: 200,
            headers: { ...corsHeaders, "Cache-Control": "public, max-age=120" },
          }
        );
      }
      errors.push("biplab: empty or invalid payload");
    } else {
      errors.push(`biplab: HTTP ${res1.status}`);
    }
  } catch (e) {
    errors.push(`biplab: ${e.message}`);
  }

  // 2. Fallback: Prayan Sil (irctc-api2)
  try {
    const host2 = env.RAPIDAPI_HOST_2 || "irctc-api2.p.rapidapi.com";
    const path2 = env.RAPIDAPI_PATH_2 || `/api/v3/getPNRStatus?pnrNumber=${pnr}`;
    const res2 = await fetch(`https://${host2}${path2}`, {
      headers: {
        "x-rapidapi-key": rapidApiKey,
        "x-rapidapi-host": host2,
        Accept: "application/json",
      },
    });
    if (res2.ok) {
      const json2 = await res2.json();
      if (json2 && json2.success && json2.data) {
        return new Response(
          JSON.stringify({
            success: true,
            provider: "irctc-api2",
            data: normalizePrayan(json2.data),
          }),
          {
            status: 200,
            headers: { ...corsHeaders, "Cache-Control": "public, max-age=120" },
          }
        );
      }
      errors.push("prayan: empty or invalid payload");
    } else {
      errors.push(`prayan: HTTP ${res2.status}`);
    }
  } catch (e) {
    errors.push(`prayan: ${e.message}`);
  }

  return new Response(
    JSON.stringify({
      success: false,
      error: "Both free API providers failed or hit their limits.",
      details: errors,
    }),
    { status: 502, headers: corsHeaders }
  );
}
