const IS_PROD = String(process.env.NODE_ENV || "").toLowerCase() === "production";

function send(res, status, body) {
	// Never leak SDK / filesystem error text to clients in production (logged server-side instead).
	if (IS_PROD && status >= 500 && body && typeof body === "object") {
		body = { error: "Server error" };
	}
	res.statusCode = status;
	res.setHeader("Content-Type", "application/json");
	// CORS is decided once by the Express `cors` middleware (explicit origin allow-list);
	// a wildcard here would override it for these endpoints.
	if (status === 204) {
		res.end();
		return;
	}
	res.end(JSON.stringify(body));
}

async function readJson(req) {
	if (req.body && typeof req.body === "object" && !Buffer.isBuffer(req.body)) {
		return req.body;
	}
	if (typeof req.body === "string" && req.body.length) {
		return JSON.parse(req.body);
	}
	const MAX = 1024 * 1024;
	let total = 0;

	const chunks = [];
	for await (const chunk of req) {
		total += chunk.length;
		if (total > MAX) {
			const err = new Error("Request body too large");
			err.status = 413;
			throw err;
		}
		chunks.push(chunk);
	}
	if (!chunks.length) return {};
	const text = Buffer.concat(chunks).toString("utf8");
	if (!text) return {};
	try {
		return JSON.parse(text);
	} catch {
		const err = new Error("Invalid JSON body");
		err.status = 400;
		throw err;
	}
}

function getQueryId(req) {
	if (req.query && req.query.id) return String(req.query.id);
	const match = String(req.url || "").match(/[?&]id=([^&]+)/);
	return match ? decodeURIComponent(match[1]) : null;
}

module.exports = { send, readJson, getQueryId };
