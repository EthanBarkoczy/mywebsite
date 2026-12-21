import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const random = () => randomBytes(32).toString("base64url");
const digest = value => createHash("sha256").update(value).digest("base64url");
const validToken = /^[A-Za-z0-9_-]{43}$/;
const same = (a,b) => typeof a === "string" && typeof b === "string" &&
  Buffer.byteLength(a) === Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a),Buffer.from(b));

// Only the private studio owner may use Google. No signup, mailbox access,
// refresh tokens, client account linking or trust in browser-supplied claims.
export function googleOwnerAuth(env, origin, fetcher) {
  if (env.PORTAL_SURFACE === "client" || env.PORTAL_DEMO === "1" ||
      !env.GOOGLE_LOGIN_CLIENT_ID || !env.GOOGLE_LOGIN_CLIENT_SECRET) return null;
  const address = (env.OWNER_LOGIN_EMAIL || env.OWNER_EMAIL || "").trim().toLowerCase();
  if (!/^[^\s@]+@gmail\.com$/.test(address)) return null;
  const id = env.GOOGLE_LOGIN_CLIENT_ID;
  const secret = env.GOOGLE_LOGIN_CLIENT_SECRET;
  const redirectUri = origin + "/api/auth/google/callback";
  const secure = origin.startsWith("https://");
  const cookieName = secure ? "__Host-flourish-google" : "flourish-google";
  const cookie = (value, age) => cookieName + "=" + value +
    "; Path=/; Max-Age=" + age + "; HttpOnly; SameSite=Lax" + (secure ? "; Secure" : "");
  const sign = value => createHmac("sha256",secret).update("flourish-owner-oauth:" + value).digest("base64url");

  return {
    address,
    clearCookie: () => cookie("",0),
    start() {
      const state = random(), verifier = random();
      const packet = [state,verifier,Date.now()].join(".");
      const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
      url.search = new URLSearchParams({
        client_id:id, redirect_uri:redirectUri, response_type:"code", scope:"openid email",
        state, code_challenge:digest(verifier), code_challenge_method:"S256",
        login_hint:address, prompt:"select_account"
      });
      return {url:url.href,cookie:cookie(packet + "." + sign(packet),600)};
    },
    async complete(requestUrl, cookieHeader = "") {
      const value = cookieHeader.split(";").map(c=>c.trim()).find(c=>c.startsWith(cookieName+"="))?.slice(cookieName.length+1) || "";
      const [state,verifier,issued,signature,extra] = value.split(".");
      if (extra !== undefined || !validToken.test(state || "") || !validToken.test(verifier || "") ||
          !/^\d{13}$/.test(issued || "") || !same(signature,sign([state,verifier,issued].join("."))) ||
          Date.now()-Number(issued)>600_000 || Number(issued)>Date.now() ||
          !same(state,requestUrl.searchParams.get("state")) || requestUrl.searchParams.has("error")) return null;
      const code = requestUrl.searchParams.get("code");
      if (!code || code.length>4096) return null;
      // The server exchanges the one-time code using its private client secret,
      // the fixed redirect URI and PKCE verifier. Only Google's HTTPS userinfo
      // endpoint is trusted to identify the resulting access token.
      const exchange = await fetcher("https://oauth2.googleapis.com/token",{
        method:"POST", redirect:"error", signal:AbortSignal.timeout(8000),
        headers:{"Content-Type":"application/x-www-form-urlencoded"},
        body:new URLSearchParams({code,client_id:id,client_secret:secret,redirect_uri:redirectUri,
          grant_type:"authorization_code",code_verifier:verifier})
      });
      if (!exchange.ok) return null;
      const credentials = await exchange.json();
      if (typeof credentials.access_token !== "string" || !credentials.access_token ||
          String(credentials.token_type).toLowerCase() !== "bearer") return null;
      const response = await fetcher("https://openidconnect.googleapis.com/v1/userinfo",{
        redirect:"error", signal:AbortSignal.timeout(8000),
        headers:{Authorization:"Bearer " + credentials.access_token}
      });
      if (!response.ok) return null;
      const identity = await response.json();
      if (identity.email_verified !== true || typeof identity.sub !== "string" || !identity.sub ||
          typeof identity.email !== "string" || identity.email.toLowerCase() !== address) return null;
      return address;
    }
  };
}
