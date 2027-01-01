// Contact-page enhancement only. No network requests or browser storage.
(() => {
    const form = document.querySelector('#inquiry-form');
    const directEmail = document.querySelector('#contact-section a[href^="mailto:"]');
    if (!form || !directEmail) return;
    const draft = document.querySelector('#inquiry-draft');
    const heading = document.querySelector('#draft-heading');
    const text = document.querySelector('#draft-text');
    const open = document.querySelector('#draft-open');
    const exampleGroup = document.querySelector('#inquiry-example');
    const aspectGroup = document.querySelector('#inquiry-aspect-group');
    const interactionOption = document.querySelector('#inquiry-aspect-interaction');
    const draftRecipient = document.querySelector('#draft-recipient');
    const detailsLabel = document.querySelector('#inquiry-details-label');
    const detailsHint = document.querySelector('#inquiry-details-hint');
    const draftSubject = document.querySelector('#draft-subject');
    const siteGroup = document.querySelector('#inquiry-site-group');
    const siteHint = document.querySelector('#inquiry-site-hint');
    // Map the visitor's chosen starting point to readable email text.
    // Unknown values are ignored; do not infer a website status from a service link.
    const siteStatuses = {
        live: 'Existing website online',
        offline: 'Existing website not currently online',
        new: 'No website yet',
        unsure: 'Not sure',
    };
    const updateSiteField = () => {
        const status = form.elements.siteStatus.value;
        const noSite = status === 'new';
        siteGroup.hidden = noSite;
        form.elements.site.disabled = noSite;
        // Retain the visitor's earlier address if they change their mind.
        // The hidden address is excluded from the draft, not silently erased.
        siteHint.textContent = status === 'offline'
            ? "If you know the old public address, enter it here. No passwords or private links."
            : "A public address, like example.com. Please don't include passwords or private links.";
    };
    // Each copy control writes exactly the adjacent, visible field.
    const copyFields = [
        ['#draft-copy-recipient', draftRecipient, '#draft-recipient-status', 'Address'],
        ['#draft-copy-subject', draftSubject, '#draft-subject-status', 'Subject'],
        ['#draft-copy', text, '#draft-status', 'Message'],
    ].map(([button, field, region, label]) => ({
        button: document.querySelector(button), field, region: document.querySelector(region), label,
    }));
    let draftRevision = 0;
    const resetCopyFeedback = () => {
        draftRevision++;
        for (const { region } of copyFields) region.textContent = '';
    };
    const services = {
        design: 'Website design or redesign', build: 'Build a website',
        care: 'Website maintenance', 'one-update': 'One-time website update', unsure: 'Website inquiry',
    };
    // Keep these prompts short, and don't replace anything a visitor has typed.
    const prompts = {
        design: ['What should work better on your website?', 'For example: make services easier to find or get more people to request an estimate.'],
        build: ['What should customers be able to do on the new site?', 'For example: see your services, get directions, or request an appointment.'],
        care: ['What needs to be updated or maintained?', 'For example: update hours, replace photos, or fix something that stopped working.'],
        'one-update': ['What would you like changed this time?', 'Tell me the page and what should change, like the new hours or which photo to replace. No login details needed.'],
        unsure: ['What would you like help with?', 'A sentence or two is enough. Tell me what’s hard for customers right now.'],
    };
    const updatePrompt = () => {
        const selected = form.elements.service.value;
        const status = form.elements.siteStatus.value;
        let prompt = Object.hasOwn(prompts, selected) ? prompts[selected] : prompts.unsure;
        // A redesign question makes no sense to someone without a website.
        // Guide them without changing their chosen service or any typed details.
        if (status === 'new' && ['design', 'build', 'unsure'].includes(selected)) {
            prompt = prompts.build;
        } else if (status === 'new') {
            prompt = ['What would you like help with?', 'If you need a first website, you can also choose “Build a website” above.'];
        } else if (status === 'offline' && ['design', 'care', 'one-update', 'unsure'].includes(selected)) {
            prompt = ['What would you like help getting back online or changing?', 'For example: the site stopped loading, the domain expired, or you want to update the old site. No login details needed.'];
        }
        const [label, hint] = prompt;
        detailsLabel.textContent = label + ' (required)';
        detailsHint.textContent = hint;
    };
    // A URL can choose a known service or example, never change the recipient
    // or insert its own text. Add a new slug here and in the HTML select.
    const examples = {
        hedge: {name:'Hedge Company', interaction:'Appointment booking'},
        roofing: {name:'Red Rim Roofing', interaction:'Estimate request'},
        landscaping: {name:'Juniper & Gravel', interaction:'Consultation planner'},
    };
    const aspects = {style:'Visual style and layout',pages:'Service pages and navigation'};
    let previousExample = '';
    const selectedExample = () => {
        const slug = form.elements.exampleChoice.value;
        return !exampleGroup.hidden && Object.hasOwn(examples, slug) ? examples[slug] : null;
    };
    const updateExample = () => {
        const example = selectedExample();
        const slug = form.elements.exampleChoice.value;
        // Don't carry a stale feature selection into a different concept.
        if (previousExample !== slug) form.elements.exampleAspect.value = '';
        previousExample = slug;
        aspectGroup.hidden = !example;
        form.elements.exampleAspect.disabled = !example;
        interactionOption.textContent = example?.interaction || 'Customer request flow';
    };
    // A planning preference is not a service selection or a contract.
    // Only these fixed values may enter from the URL or into the draft.
    const updatePreferences = {
        self: 'I would like to make my own updates',
        studio: 'I would like help with updates',
        unsure: 'I would like to discuss the update options',
    };
    const query = new URLSearchParams(location.search);
    const interest = query.get('interest');
    const exampleSlug = query.get('example');
    const updateChoice = query.get('updates');
    if (Object.hasOwn(updatePreferences, updateChoice)) form.elements.updates.value = updateChoice;
    if (Object.hasOwn(services, interest)) form.elements.service.value = interest;
    updatePrompt();
    updateSiteField();
    if (Object.hasOwn(examples, exampleSlug)) {
        exampleGroup.hidden = false;
        exampleGroup.disabled = false;
        form.elements.exampleChoice.value = exampleSlug;
    }
    updateExample();
    // The goal links are explicit choices from the gallery. Only a fixed
    // feature token and a known example can preselect its request flow.
    // Arbitrary query text and other demo details never enter the draft.
    if (selectedExample() && query.get('feature') === 'customer-request') {
        form.elements.exampleAspect.value = 'interaction';
    }
    const mailto = directEmail.getAttribute('href');
    draftRecipient.value = directEmail.textContent.trim();
    const clean = (value, max) => value.trim().slice(0, max).toWellFormed();
    form.addEventListener('submit', (event) => {
        event.preventDefault();
        const details = clean(form.elements.details.value, 600);
        if (!details) {
            form.elements.details.setCustomValidity('Please tell me a little about your project.');
            form.elements.details.reportValidity();
            return;
        }
        const service = form.elements.service.value;
        const subject = Object.hasOwn(services, service) ? services[service] : services.unsure;
        const status = form.elements.siteStatus.value;
        const siteStatus = Object.hasOwn(siteStatuses, status) ? siteStatuses[status] : '';
        const site = status === 'new' ? '' : clean(form.elements.site.value, 150);
        const example = selectedExample();
        const aspect = form.elements.exampleAspect.value;
        const preference = !example ? '' : aspect === 'interaction' ? example.interaction :
            Object.hasOwn(aspects, aspect) ? aspects[aspect] : '';
        const name = clean(form.elements.business.value, 100);
        const timing = clean(form.elements.timing.value, 100);
        const updateChoice = form.elements.updates.value;
        const updates = Object.hasOwn(updatePreferences, updateChoice) ? updatePreferences[updateChoice] : '';
        const body = [
            'Hi Flourish Web Studio,', '', 'I’m reaching out about: ' + subject,
            ...(example ? ['Flourish example I liked: ' + example.name] : []),
            ...(preference ? ['What stood out: ' + preference] : []),
            ...(name ? ['Business: ' + name] : []),
            ...(siteStatus ? ['Website status: ' + siteStatus] : []),
            ...(site ? ['Current website: ' + site] : []),
            ...(updates ? ['Future updates (preference): ' + updates] : []),
            ...(timing ? ['Target timing: ' + timing] : []), '', details,
        ].join('\r\n');
        // Populate a plain-text display and encode each mailto component.
        // The recipient is the same fixed address used by the contact card.
        draftSubject.value = subject;
        text.value = body;
        open.href = mailto + '?subject=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(body);
        draft.hidden = false;
        resetCopyFeedback();
        heading.focus();
    });
    form.addEventListener('input', () => {
        updatePrompt();
        updateSiteField();
        updateExample();
        form.elements.details.setCustomValidity('');
        resetCopyFeedback();
        draft.hidden = true; // Re-prepare after editing so the email never uses stale text.
    });
    for (const { button, field, region, label } of copyFields) {
        button.addEventListener('click', async () => {
            if (draft.hidden) return;
            const revision = draftRevision;
            region.textContent = '';
            try {
                // Write directly from the click so mobile browsers retain user activation.
                await navigator.clipboard.writeText(field.value);
                if (revision === draftRevision) region.textContent = label + ' copied.';
            } catch {
                // Don't select a stale field if the visitor edited or rebuilt the draft.
                if (revision !== draftRevision) return;
                field.focus();
                field.select();
                region.textContent = label + ' selected. Use your device’s Copy command.';
            }
        });
    }
    form.hidden = false;
})();
