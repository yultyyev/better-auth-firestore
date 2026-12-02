import { fromNodeHeaders, toNodeHandler } from "better-auth/node";
import cors from "cors";
import express from "express";
import { onInit } from "firebase-functions/v2/core";
import { onRequest } from "firebase-functions/v2/https";
import { defineSecret } from "firebase-functions/params";
import { type Auth, createAuth } from "./auth.js";

const betterAuthSecret = defineSecret("BETTER_AUTH_SECRET");

let auth: Auth;
let authHandler: ReturnType<typeof toNodeHandler>;
// Runs once per instance, before its first request, with secrets available.
onInit(() => {
	auth = createAuth();
	authHandler = toNodeHandler(auth);
});

const app = express();

// Lets a frontend on another origin call the API with a bearer token and read
// the token Better Auth returns in the `set-auth-token` header.
const trustedOrigins = (process.env.BETTER_AUTH_TRUSTED_ORIGINS ?? "")
	.split(",")
	.map((origin) => origin.trim())
	.filter(Boolean);
app.use(cors({ origin: trustedOrigins, exposedHeaders: ["set-auth-token"] }));

// Better Auth's Express integration. No express.json() in front of it: Cloud
// Functions has already parsed the body, and Better Auth reads it from there.
app.all("/api/auth/*splat", (req, res) => authHandler(req, res));

// A page that needs a session: shows the user, or sends them to /login.
app.get("/protected", async (req, res) => {
	const session = await auth.api.getSession({
		headers: fromNodeHeaders(req.headers),
	});
	if (!session) {
		res.redirect("/login");
		return;
	}
	res.set("Cache-Control", "private");
	res.send(`<!doctype html>
<meta charset="utf-8">
<title>Protected</title>
<p>Signed in as ${escapeHtml(session.user.email)}.</p>
<button id="sign-out">Sign out</button>
<script>
document.getElementById("sign-out").onclick = async () => {
	await fetch("/api/auth/sign-out", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
	location.href = "/login";
};
</script>`);
});

export const api = onRequest({ secrets: [betterAuthSecret] }, app);

function escapeHtml(text: string) {
	return text.replace(
		/[&<>"']/g,
		(c) =>
			({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
				c
			] as string,
	);
}
