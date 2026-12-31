// Starter tasks are copied to each client's private work list. Changing a
// template affects future additions, not work already assigned to a client.
export const checklistTemplates = {
  launch: [
    ["scope", "Confirm scope, pages, goals, and approval contact"],
    ["assets", "Collect brand assets, photos, and draft copy"],
    ["access", "Confirm domain and hosting access"],
    ["responsive", "Review mobile, keyboard navigation, and accessibility"],
    ["forms", "Test contact forms, phone links, and email delivery"],
    ["search", "Check page titles, descriptions, links, and indexing settings"],
    ["approval", "Get client approval and confirm the launch date"],
    ["handoff", "Verify the live site and hand over the editing guide"]
  ],
  handoff: [
    ["updates", "Agree who will make future website updates and what help is included"],
    ["domain", "Confirm the domain registration account, renewal owner, and notices"],
    ["hosting", "Confirm hosting and paid tool access, billing responsibility, and renewals"],
    ["files", "Prepare the agreed site files, licenses, and editing guide"],
    ["secure", "Arrange separate account access where available; never store credentials here"],
    ["receipt", "Confirm the client received the agreed materials and knows how to request help"]
  ],
  care: [
    ["requests", "Review this month's client requests and priorities"],
    ["content", "Check hours, seasonal offers, and service details with the client"],
    ["leads", "Test contact forms and lead delivery"],
    ["links", "Check priority pages for broken links and mobile issues"],
    ["updates", "Review backups and any updates covered by the plan"],
    ["summary", "Send the client a short summary of work completed"]
  ]
};


// The same generated keys drive the owner preview and the transactional
// insert. Care is month-scoped; launch and optional handoff are one-time.
export function checklistOptions(day) {
  const choices = [["launch","Website launch",["launch"]],["care","Ongoing website care",["care"]],
    ["both","Launch + ongoing care",["launch","care"]],["handoff","Website handoff and access",["handoff"]]];
  return choices.map(([key,label,groups])=>({
    key,label,month:groups.includes("care") ? day.slice(0,7) : "",
    items:groups.flatMap(group=>checklistTemplates[group].map(([id,title])=>({
      title,checklist:group,templateKey:group+(group==="care" ? ":"+day.slice(0,7) : "")+":"+id
    })))
  }));
}
