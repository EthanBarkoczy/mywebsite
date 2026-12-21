// Contact-page enhancement only. No network requests or browser storage.
(() => {
    const form = document.querySelector('#inquiry-form');
    const directEmail = document.querySelector('#contact-section a[href^="mailto:"]');
    if (!form || !directEmail) return;
    const draft = document.querySelector('#inquiry-draft');
    const heading = document.querySelector('#draft-heading');
    const text = document.querySelector('#draft-text');
    const open = document.querySelector('#draft-open');
    const copy = document.querySelector('#draft-copy');
    const exampleNote = document.querySelector('#inquiry-example');
    const draftRecipient = document.querySelector('#draft-recipient');
    const detailsLabel = document.querySelector('#inquiry-details-label');
    const detailsHint = document.querySelector('#inquiry-details-hint');
    const draftSubject = document.querySelector('#draft-subject');
    const status = document.querySelector('#draft-status');
    const services = {
        design: 'Website design or redesign', build: 'Build a website',
        care: 'Website maintenance', unsure: 'Website inquiry',
    };
    // Keep these prompts short, and don't replace anything a visitor has typed.
    const prompts = {
        design: ['What should work better on your website?', 'For example: make services easier to find or get more people to request an estimate.'],
        build: ['What should customers be able to do on the new site?', 'For example: see your services, get directions, or request an appointment.'],
        care: ['What needs to be updated or maintained?', 'For example: update hours, replace photos, or fix something that stopped working.'],
        unsure: ['What would you like help with?', 'A sentence or two is enough. Tell me what’s hard for customers right now.'],
    };
    const updatePrompt = () => {
        const selected = form.elements.service.value;
        const [label, hint] = Object.hasOwn(prompts, selected) ? prompts[selected] : prompts.unsure;
        detailsLabel.textContent = label + ' (required)';
        detailsHint.textContent = hint;
    };
    // A URL can choose a known service or example, never change the recipient
    // or insert its own text. To add an example, add its slug and label here.
    const examples = {
        hedge: 'Hedge Company', roofing: 'Red Rim Roofing', landscaping: 'Juniper & Gravel',
    };
    const query = new URLSearchParams(location.search);
    const interest = query.get('interest');
    const exampleSlug = query.get('example');
    const example = Object.hasOwn(examples, exampleSlug) ? examples[exampleSlug] : '';
    if (Object.hasOwn(services, interest)) form.elements.service.value = interest;
    updatePrompt();
    if (example) {
        exampleNote.textContent = 'Example you liked: ' + example;
        exampleNote.hidden = false;
    }
    const mailto = directEmail.getAttribute('href');
    draftRecipient.href = mailto;
    draftRecipient.textContent = directEmail.textContent;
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
        const site = clean(form.elements.site.value, 150);
        const name = clean(form.elements.business.value, 100);
        const timing = clean(form.elements.timing.value, 100);
        const body = [
            'Hi Flourish Web Studio,', '', 'I’m reaching out about: ' + subject,
            ...(example ? ['Flourish example I liked: ' + example] : []),
            ...(name ? ['Business: ' + name] : []),
            ...(site ? ['Current website: ' + site] : []),
            ...(timing ? ['Target timing: ' + timing] : []), '', details,
        ].join('\r\n');
        // Populate a plain-text display and encode each mailto component.
        // The recipient is the same fixed address used by the contact card.
        draftSubject.textContent = subject;
        text.value = body;
        open.href = mailto + '?subject=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(body);
        draft.hidden = false;
        status.textContent = '';
        heading.focus();
    });
    form.addEventListener('input', () => {
        updatePrompt();
        form.elements.details.setCustomValidity('');
        draft.hidden = true; // Re-prepare after editing so the email never uses stale text.
    });
    copy.addEventListener('click', async () => {
        try {
            await navigator.clipboard.writeText(text.value);
            status.textContent = 'Draft copied.';
        } catch {
            text.focus();
            text.select();
            status.textContent = 'Draft selected. Use your device’s Copy command.';
        }
    });
    form.hidden = false;
})();
