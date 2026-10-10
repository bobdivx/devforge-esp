/**
 * API Relay pour contourner le problème HTTPS → HTTP
 * 
 * L'app HTTPS ne peut pas appeler directement l'ESP en HTTP.
 * Cette route serveur fait le relai :
 * Client HTTPS → Serveur HTTPS → ESP HTTP local
 */

import type { APIRoute } from "astro";

export const POST: APIRoute = async ({ request }) => {
  try {
    const body = await request.json();
    const { espUrl, path, method = "GET", headers = {}, body: espBody } = body;

    if (!espUrl || !path) {
      return new Response(JSON.stringify({ error: "espUrl and path required" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }

    // Construire l'URL complète
    const targetUrl = new URL(path, espUrl);

    // Faire la requête vers l'ESP
    const espResponse = await fetch(targetUrl.toString(), {
      method,
      headers: {
        ...headers,
        "Content-Type": "application/json",
      },
      body: espBody ? JSON.stringify(espBody) : undefined,
      signal: AbortSignal.timeout(8000),
    });

    const data = await espResponse.text();
    
    return new Response(JSON.stringify({
      ok: espResponse.ok,
      status: espResponse.status,
      data,
      headers: Object.fromEntries(espResponse.headers.entries()),
    }), {
      status: 200,
      headers: { 
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*",
      },
    });
  } catch (error) {
    return new Response(JSON.stringify({
      ok: false,
      status: 0,
      error: error instanceof Error ? error.message : "Request failed",
    }), {
      status: 200, // 200 car on retourne une réponse structurée
      headers: { 
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*",
      },
    });
  }
};

export const OPTIONS: APIRoute = async () => {
  return new Response(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
    },
  });
};
