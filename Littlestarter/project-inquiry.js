// Keep these keys in sync with the contact links on the concept demo pages.
// Only the feature key travels here. Demo answers and personal details stay behind.
(() => {
    const examples = new Map([
        ["appointments", "online appointment requests"],
        ["estimates", "online estimate requests"],
        ["consultations", "a consultation planner"],
    ]);
    const key = new URLSearchParams(window.location.search).get("example");
    const feature = examples.get(key);
    const context = document.querySelector("#inquiry-context");
    const email = document.querySelector("#project-email");
    if (!feature || !context || !email) return;

    context.textContent = `Starting point from the example: ${feature}. Tell me what you’d want it to do for your business.`;
    context.hidden = false;

    // Reuse the address from the HTML so there’s only one place to edit this link.
    const draft = new URL(email.href);
    draft.searchParams.set("subject", `Website project inquiry: ${feature}`);
    // mailto expects percent-encoded spaces rather than the '+' used by form encoding.
    email.href = `${draft.protocol}${draft.pathname}?subject=${encodeURIComponent(draft.searchParams.get("subject"))}`;
})();
