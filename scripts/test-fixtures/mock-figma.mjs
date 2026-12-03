// An isolated MCP subprocess fixture. Every request is intercepted; no live
// Figma or Anthropic credentials or network connections are used.
globalThis.fetch = async (value, options) => {
  const url = new URL(String(value));
  if (url.hostname === "renders.invalid") return new Response(new Uint8Array([137, 80, 78, 71]));
  if (url.hostname !== "api.figma.com") throw new Error("Unexpected fixture host");
  if (options?.headers?.Authorization !== "Bearer synthetic-integration-token") throw new Error("MCP access token was not forwarded");
  if (url.pathname === "/v1/me") return Response.json({ id: "synthetic", handle: "Synthetic reviewer" });
  const text = { id: "3:1", type: "TEXT", name: "Label", characters: "Synthetic copy" };
  const frame = { id: "2:1", type: "FRAME", name: "Screen", children: url.searchParams.has("depth") ? [] : [text] };
  const section = { id: "1:1", type: "SECTION", name: "Section", children: [frame] };
  if (url.pathname.endsWith("/nodes")) {
    const ids = url.searchParams.get("ids").split(",");
    return Response.json({ nodes: Object.fromEntries(ids.map(id => [id, { document: id === frame.id ? frame : section, components: {}, styles: {} }])) });
  }
  if (url.pathname.includes("/variables/")) return Response.json({ meta: { variables: {} } });
  if (url.pathname.startsWith("/v1/images/")) {
    return Response.json({ images: Object.fromEntries(url.searchParams.get("ids").split(",").map(id => [id, `https://renders.invalid/${id}`])) });
  }
  if (url.pathname.startsWith("/v1/files/")) {
    return Response.json({ document: { type: "DOCUMENT", children: [{ id: "0:1", type: "CANVAS", name: "Page", children: [frame] }] }, components: {}, styles: {} });
  }
  throw new Error("Unexpected fixture endpoint: " + url.pathname);
};
