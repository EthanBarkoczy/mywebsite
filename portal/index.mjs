// Vercel detects an exported Express app. Keep the listener for local work
// in server.mjs; the hosted entry point does not bind a port.
import express from "express";
import { makePortalHandler } from "./server.mjs";

export function createHostedPortal(env = process.env, fetcher = fetch, options = {}) {
  const app=express();
  app.disable("x-powered-by");
  let initialized;
  const deploymentEnv={...env,NODE_ENV:"production",VERCEL:"1"};
  if (!deploymentEnv.PORTAL_ORIGIN && env.VERCEL_ENV==="preview" && env.VERCEL_URL)
    deploymentEnv.PORTAL_ORIGIN="https://"+env.VERCEL_URL;
  app.use(async (req,res)=>{
    try {
      // Retry on initialization failures instead of caching the rejection.
      initialized ??= makePortalHandler(deploymentEnv,fetcher,options).catch(err=>{
        initialized=undefined;
        throw err;
      });
      const {handler}=await initialized;
      await handler(req,res);
    } catch(err) {
      console.error("Portal initialization failed.",err.code || err.name);
      if (!res.headersSent) res.status(503).set({"Cache-Control":"no-store","X-Robots-Tag":"noindex, nofollow"}).json({error:"The portal is not configured or is temporarily unavailable."});
      else res.end();
    }
  });
  return app;
}
export default createHostedPortal();
