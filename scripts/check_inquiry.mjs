import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const source=new URL('../Littlestarter/',import.meta.url);
const read=name=>readFileSync(new URL(name,source),'utf8');
const code=read('inquiry.js');
const email='flourishwebstudio@gmail.com';
function setup(search, clipboard) {
    const f=()=>({value:'',hidden:true,handlers:{},focus(){this.focused=true;},select(){this.selected=true;},
        addEventListener(key,fn){this.handlers[key]=fn;}});
    const details={value:'',setCustomValidity(s){this.validation=s;},reportValidity(){this.reported=true;}};
    const form={...f(),elements:{service:{value:'unsure'},business:{value:''},site:{value:''},siteStatus:{value:''},exampleChoice:{value:''},exampleAspect:{value:''},updates:{value:''},timing:{value:''},details}};
    const draft=f(), heading=f(), text=f(), open=f(), copy=f(), status=f(), example=f(), recipient=f(), label=f(), hint=f(), subject=f(), copyAddress=f(), copySubject=f(), addressStatus=f(), subjectStatus=f(), siteGroup=f(), siteHint=f(), aspectGroup=f(), interactionOption=f();
    const selectors={
        '#inquiry-form':form,'#contact-section a[href^="mailto:"]':{getAttribute:()=> 'mailto:'+email,textContent:email},
        '#inquiry-details-label':label,'#inquiry-details-hint':hint,'#draft-subject':subject,
        '#inquiry-draft':draft,'#draft-heading':heading,'#draft-text':text,
        '#draft-copy-recipient':copyAddress,'#draft-copy-subject':copySubject,
        '#draft-recipient-status':addressStatus,'#draft-subject-status':subjectStatus,
        '#inquiry-site-group':siteGroup,'#inquiry-site-hint':siteHint,
        '#inquiry-example':example,'#inquiry-aspect-group':aspectGroup,'#inquiry-aspect-interaction':interactionOption,'#draft-recipient':recipient,'#draft-open':open,'#draft-copy':copy,'#draft-status':status,
    };
    runInNewContext(code,{document:{querySelector:s=>selectors[s]},location:{search},URLSearchParams,navigator:{clipboard}});
    return {form,draft,siteGroup,siteHint,aspectGroup,interactionOption,heading,text,open,copy,status,details,example,recipient,label,hint,subject,copyAddress,copySubject,addressStatus,subjectStatus, submit:()=> {
        let prevented=false;form.handlers.submit({preventDefault(){prevented=true;}});assert.equal(prevented,true);
    }};
}
test('visitor follows a service link and prepares an unsent email with encoded text',()=>{
    const x=setup('?interest=care');
    assert.equal(x.form.hidden,false);
    assert.equal(x.form.elements.service.value,'care');
    x.form.elements.business.value='Maple & Pine';
    x.details.value='Can you help with hours? &bcc=other@example.test';
    x.submit();
    assert.equal(x.draft.hidden,false);
    assert.equal(x.heading.focused,true);
    const mail=new URL(x.open.href);
    assert.equal(mail.pathname,email);
    assert.equal(x.recipient.value,email);
    assert.equal(mail.searchParams.get('subject'),'Website maintenance');
    assert.equal(mail.searchParams.get('body'),x.text.value);
    assert.equal(mail.searchParams.has('bcc'),false);
    assert.match(x.text.value,/Business: Maple & Pine/);
    assert.doesNotMatch(x.text.value,/Current website:|Target timing:/);
    x.form.handlers.input();
    assert.equal(x.draft.hidden,true);
});
test('unknown interest is ignored and whitespace-only content is rejected',()=>{
    const x=setup('?interest=constructor&example=__proto__');
    assert.equal(x.example.hidden,true);
    assert.equal(x.form.elements.service.value,'unsure');
    x.details.value='   ';
    x.submit();
    assert.equal(x.draft.hidden,true);
    assert.equal(x.details.reported,true);
    x.form.handlers.input();
    assert.equal(x.details.validation,'');
});
test('copy uses the current displayed recipient, subject and message',async()=>{
    const copied=[];
    const x=setup('?interest=one-update&recipient=ignored@example.test',{writeText:async s=>{copied.push(s);}});
    x.details.value='Please call to discuss.';
    x.submit();
    await x.copyAddress.handlers.click();
    await x.copySubject.handlers.click();
    await x.copy.handlers.click();
    assert.deepEqual(copied,[email,'One-time website update',x.text.value]);
    assert.equal(x.addressStatus.textContent,'Address copied.');
    assert.equal(x.subjectStatus.textContent,'Subject copied.');
    assert.equal(x.status.textContent,'Message copied.');
    x.form.elements.service.value='build';
    x.form.handlers.input();
    assert.equal(x.draft.hidden,true);
    assert.equal(x.addressStatus.textContent,'');
    await x.copy.handlers.click();
    assert.equal(copied.length,3);
    x.submit();
    await x.copySubject.handlers.click();
    assert.equal(copied.at(-1),'Build a website');
});

test('missing or rejected clipboard access selects only the correct read-only field',async()=>{
    for (const clipboard of [undefined,{writeText:async ()=>{throw new Error('denied');}}]) {
        for(const [button,field,status,label] of [
            ['copyAddress','recipient','addressStatus','Address'],
            ['copySubject','subject','subjectStatus','Subject'],
            ['copy','text','status','Message'],
        ]) {
            const x=setup('',clipboard);
            x.details.value='Please call to discuss.';
            x.submit();
            await x[button].handlers.click();
            assert.equal(x[field].focused,true);
            assert.equal(x[field].selected,true);
            assert.match(x[status].textContent,new RegExp(label+' selected.*Copy command'));
            for (const other of ['recipient','subject','text'].filter(n=>n!==field)) assert.equal(x[other].selected,undefined);
        }
    }
});

test('late clipboard rejection after edits does not select or show stale feedback',async()=>{
    let reject;
    const x=setup('',{writeText:()=>new Promise((_,r)=>{reject=r;})});
    x.details.value='Original draft.';
    x.submit();
    const pending=x.copy.handlers.click();
    x.details.value='Changed draft.';
    x.form.handlers.input();
    x.submit();
    reject(new Error('denied'));
    await pending;
    assert.equal(x.status.textContent,'');
    assert.equal(x.text.selected,undefined);
    assert.match(x.text.value,/Changed draft/);
});
test('all three service links enter the inquiry and no-script email and phone remain',()=>{
    for(const service of ['design','build','care'])
        assert.ok(read('services.html').includes('contact.html?interest='+service+'#project-inquiry'));
    const contact=read('contact.html');
    assert.match(contact,/<form id="inquiry-form"[^>]+ hidden>/);
    for(const s of ['id="project-inquiry"','href="mailto:','href="tel:']) assert.ok(contact.includes(s));
});

test('each demo deep-links to a tailored draft for the new inbox',()=>{
    for(const [slug,label] of Object.entries({hedge:'Hedge Company',roofing:'Red Rim Roofing',landscaping:'Juniper & Gravel'})) {
        assert.ok(read('examples/'+slug+'/index.html').includes('contact.html?interest=design&amp;example='+slug+'#project-inquiry'));
        const x=setup('?interest=design&example='+slug+'&recipient=wrong@example.test');
        assert.equal(x.example.hidden,false);
        assert.equal(x.form.elements.exampleChoice.value,slug);
        assert.equal(x.example.disabled,false);
        x.details.value='I want a site like this.';
        x.submit();
        assert.equal(new URL(x.open.href).pathname,email);
        assert.ok(x.text.value.includes('Flourish example I liked: '+label));
    }
    for(const page of ['contact.html','index.html']) {
        assert.ok(read(page).includes('mailto:'+email));
        assert.ok(!read(page).includes('cortelisstudios@gmail.com'));
    }
});

test('guidance changes by service without replacing the visitor’s details',()=>{
    const x=setup('?interest=care');
    assert.match(x.label.textContent,/updated or maintained/);
    assert.match(x.hint.textContent,/hours/);
    x.details.value='Please help our customers find our menu.';
    x.form.elements.service.value='build';
    x.form.elements.timing.value='Before spring opening';
    x.form.handlers.input();
    assert.match(x.label.textContent,/customers.*new site/);
    assert.equal(x.details.value,'Please help our customers find our menu.');
    x.submit();
    assert.equal(x.subject.value,'Build a website');
    assert.match(new URL(x.open.href).searchParams.get('body'),/Target timing: Before spring opening/);
    assert.ok(read('services.html').includes('contact.html?interest=unsure#project-inquiry'));
    assert.ok(read('contact.html').includes('aria-describedby="inquiry-details-hint"'));
});

test('service cards send each starting point to its matching inquiry',()=>{
    const html=read('services.html');
    const cards=[...html.matchAll(/<article class="service-card">([\s\S]*?)<\/article>/g)].map(match=>match[1]);
    assert.equal(cards.length,3);
    for(const [i,interest,example] of [[0,'build','roofing'],[1,'design','hedge'],[2,'care',null]]) {
        assert.ok(cards[i].includes('href="contact.html?interest='+interest+'#project-inquiry"'));
        if(example) assert.ok(cards[i].includes('href="examples/'+example+'/index.html"'));
    }
    assert.ok(html.includes('href="contact.html?interest=unsure#project-inquiry"'));
});

test('one-time updates have their own draft without changing the inbox or ongoing care',()=>{
    const x=setup('?interest=one-update&to=ignored@example.test');
    assert.match(x.label.textContent,/changed this time/);
    assert.match(x.hint.textContent,/No login details needed/);
    x.details.value='Please change Saturday hours on the Contact page.';
    x.submit();
    const draft=new URL(x.open.href);
    assert.equal(draft.pathname,email);
    assert.equal(draft.searchParams.get('subject'),'One-time website update');
    assert.match(draft.searchParams.get('body'),/Saturday hours on the Contact page/);
    assert.ok(read('services.html').includes('contact.html?interest=one-update#project-inquiry'));
    assert.ok(read('contact.html').includes('option value="one-update"'));
    assert.equal(setup('?interest=care').form.elements.service.value,'care');
});

test('both galleries jump to working concept demos and every concept page returns to the matching inquiry',()=>{
    const projects={
        hedge:{demo:'booking.html',pages:['index.html','about.html','bullion.html','faq.html','visit.html','booking.html','owner.html']},
        roofing:{demo:'estimate.html',pages:['index.html','about.html','services.html','estimate.html']},
        landscaping:{demo:'consultation.html',pages:['index.html','about.html','services.html','consultation.html']},
    };
    for(const [slug,{demo,pages}] of Object.entries(projects)){
        for(const gallery of ['index.html','examples.html'])
            assert.ok(read(gallery).includes('class="example-demo-link" href="examples/'+slug+'/'+demo+'"'));
        for(const page of pages){
            const source=read('examples/'+slug+'/'+page);
            const strip=source.match(/<aside class="concept(?:-bar)?">([\s\S]*?)<\/aside>/)?.[1];
            assert.ok(strip?.includes('href="../../examples.html"'));
            assert.ok(strip?.includes('href="../../contact.html?interest=design&amp;example='+slug+'#project-inquiry"'));
        }
        const source=read('examples/'+slug+'/'+demo);
        assert.equal((source.match(/Ask Flourish about a site like this/g)||[]).length,2);
    }
});

test('site status is optional, independent of the requested service, and never read from query text',()=>{
    const x=setup('?interest=care&siteStatus=live&site=unknown.example');
    x.details.value='Help with website updates.';
    x.submit();
    assert.doesNotMatch(x.text.value,/Website status:|Current website:/);
    assert.equal(x.form.elements.service.value,'care');
    assert.equal(x.siteGroup.hidden,false);
    x.form.elements.siteStatus.value='offline';
    x.form.handlers.input();
    assert.match(x.siteHint.textContent,/old public address/);
    assert.match(x.label.textContent,/getting back online/);
    assert.equal(x.draft.hidden,true);
    x.form.elements.site.value='example.test';
    x.submit();
    assert.match(x.text.value,/Website status: Existing website not currently online/);
    assert.match(x.text.value,/Current website: example.test/);
    assert.equal(x.subject.value,'Website maintenance');
});
test('no-site choice hides and disables the address and excludes stale values from draft',()=>{
    const x=setup('?interest=build');
    x.details.value='Build a site with a menu.';
    x.form.elements.site.value='old.example.test';
    x.form.elements.siteStatus.value='new';
    x.form.handlers.input();
    assert.equal(x.siteGroup.hidden,true);
    assert.equal(x.form.elements.site.disabled,true);
    x.submit();
    assert.match(x.text.value,/Website status: No website yet/);
    assert.doesNotMatch(x.text.value,/old.example.test|Current website:/);
    x.form.elements.siteStatus.value='live';
    x.form.handlers.input();
    assert.equal(x.siteGroup.hidden,false);
    assert.equal(x.form.elements.site.disabled,false);
    assert.equal(x.form.elements.site.value,'old.example.test');
    assert.equal(x.draft.hidden,true);
    x.submit();
    assert.match(x.text.value,/Website status: Existing website online/);
    assert.match(x.text.value,/Current website: old.example.test/);
});

test('changing the starting point adjusts guidance without changing chosen service or typed details',()=>{
    const x=setup('?interest=design');
    x.details.value='Make it easy to see our menu.';
    x.form.elements.siteStatus.value='new';
    x.form.handlers.input();
    assert.match(x.label.textContent,/customers.*new site/);
    assert.equal(x.form.elements.service.value,'design');
    assert.equal(x.details.value,'Make it easy to see our menu.');
    x.form.elements.siteStatus.value='live';
    x.form.handlers.input();
    assert.match(x.label.textContent,/work better/);
    assert.equal(x.details.value,'Make it easy to see our menu.');
});

test('concept visitors can specify inspiration, switch examples or remove it without losing their details',()=>{
    const x=setup('?interest=design&example=roofing&exampleAspect=interaction');
    assert.equal(x.form.elements.exampleChoice.value,'roofing');
    assert.equal(x.form.elements.exampleAspect.value,'');
    assert.equal(x.interactionOption.textContent,'Estimate request');
    x.details.value='I want to help visitors request repairs.';
    x.form.elements.exampleAspect.value='interaction';
    x.form.handlers.input();
    x.submit();
    assert.match(x.text.value,/Flourish example I liked: Red Rim Roofing/);
    assert.match(x.text.value,/What stood out: Estimate request/);
    x.form.elements.exampleChoice.value='landscaping';
    x.form.handlers.input();
    assert.equal(x.draft.hidden,true);
    assert.equal(x.form.elements.exampleAspect.value,'');
    assert.equal(x.interactionOption.textContent,'Consultation planner');
    assert.equal(x.details.value,'I want to help visitors request repairs.');
    x.submit();
    assert.match(x.text.value,/Flourish example I liked: Juniper & Gravel/);
    assert.doesNotMatch(x.text.value,/What stood out:|Roofing/);
    x.form.elements.exampleAspect.value='interaction';
    x.form.handlers.input();
    x.submit();
    assert.match(x.text.value,/What stood out: Consultation planner/);
    x.form.elements.exampleChoice.value='';
    x.form.handlers.input();
    assert.equal(x.aspectGroup.hidden,true);
    assert.equal(x.form.elements.exampleAspect.disabled,true);
    x.submit();
    assert.doesNotMatch(x.text.value,/Flourish example I liked:|What stood out:/);
    assert.match(x.text.value,/I want to help visitors request repairs/);
    x.form.elements.exampleChoice.value='hedge';
    x.form.handlers.input();
    assert.equal(x.aspectGroup.hidden,false);
    assert.equal(x.form.elements.exampleAspect.disabled,false);
    assert.equal(x.form.elements.exampleAspect.value,'');
    assert.equal(x.interactionOption.textContent,'Appointment booking');
    x.form.elements.exampleAspect.value='style';
    x.form.handlers.input();
    x.submit();
    assert.match(x.text.value,/What stood out: Visual style and layout/);
});
test('ordinary and malformed links do not show inspiration or add arbitrary text to the draft',()=>{
    for (const query of ['','?example=__proto__&exampleAspect=interaction','?example=unknown']) {
        const x=setup(query);
        assert.equal(x.example.hidden,true);
        x.details.value='Sample project.';
        x.form.elements.exampleChoice.value='hedge';
        x.form.elements.exampleAspect.value='interaction';
        x.submit();
        assert.doesNotMatch(x.text.value,/Flourish example I liked:|What stood out:/);
    }
    const x=setup('?example=hedge');
    x.details.value='Sample project.';
    x.form.elements.exampleAspect.value='unknown';
    x.submit();
    assert.doesNotMatch(x.text.value,/What stood out:/);
});

test('public care example distinguishes illustrative work, client input and separate proposals',()=>{
    const html=read('services.html');
    const sample=html.match(/<section id="website-care-example"[\s\S]*?<\/section>/)?.[0];
    assert.ok(sample);
    assert.ok(read('index.html').includes('services.html#website-care-example'));
    assert.ok(html.includes('href="#website-care-example"'));
    assert.match(sample,/Fictional example[\s\S]*Monthly care summary/);
    assert.match(sample,/Needs your input[\s\S]*Separate proposal/);
    assert.match(sample,/not a client record or a promise of specific included services/);
    assert.ok(sample.includes('contact.html?interest=one-update#project-inquiry'));
    assert.ok(sample.includes('contact.html?interest=care#project-inquiry'));
});

test('project roadmap directs new builds and redesigns without requiring preparation',()=>{
    const html=read('services.html');
    const roadmap=html.match(/<section id="project-roadmap"[\s\S]*?<\/section>/)?.[0];
    assert.ok(roadmap);
    assert.match(roadmap,/<ol class="roadmap-stages">[\s\S]*Plan the project[\s\S]*Gather content and build[\s\S]*Review the preview[\s\S]*Launch and handoff[\s\S]*<\/ol>/);
    assert.match(roadmap,/separate go-live plan/);
    assert.match(roadmap,/Never send passwords/);
    assert.ok(read('index.html').includes('services.html#project-roadmap'));
    assert.ok(read('examples.html').includes('services.html#project-roadmap'));
    assert.ok(html.includes('href="#project-roadmap"'));
    for (const [interest,subject] of [['build','Build a website'],['design','Website design or redesign']]) {
        assert.ok(roadmap.includes('contact.html?interest='+interest+'#project-inquiry'));
        const x=setup('?interest='+interest);
        x.details.value='Help customers find our hours.';
        x.submit();
        assert.equal(x.subject.value,subject);
        assert.doesNotMatch(x.text.value,/Gather content and build|Launch and handoff/);
    }
    const prep=read('contact.html').match(/<details class="inquiry-prep">[\s\S]*?<\/details>/)?.[0];
    assert.ok(prep);
    assert.match(prep,/What should I have ready\?/);
    assert.doesNotMatch(prep,/<input|<form|<button|<textarea/);
});

test('appointment walkthrough uses a fixed browser-only handoff and deliberate scoped reset',()=>{
    const booking=read('examples/hedge/booking.html');
    const owner=read('examples/hedge/owner.html');
    const script=read('examples/hedge/appointments.js');
    assert.match(booking,/href="owner\.html\?view=latest#requests-title">Review this request in the owner demo/);
    assert.match(owner,/id="open-latest" hidden/);
    assert.match(owner,/href="booking\.html#next">Return to customer booking/);
    for (const page of [booking,owner]) {
        assert.match(page,/hidden id="demo-reset"/);
        assert.match(page,/id="reset-demo"/);
        assert.match(page,/id="reset-status" role="status"/);
    }
    assert.match(script,/if \(!window\.confirm\([^\n]+\)\) return;/);
    assert.match(script,/saveState\(freshState\(\)\)/);
    assert.doesNotMatch(script,/localStorage\.clear\(/);
    assert.match(script,/new URLSearchParams\(location\.search\)\.get\('view'\)==='latest'/);
});

test('roofing and landscaping result actions are preview-only and invalidated by edits',()=>{
    for (const [slug,page,script,form,result,status] of [
        ['roofing','estimate.html','roofing.js','estimate-fields','estimate-result','estimate-status'],
        ['landscaping','consultation.html','site.js','project-fields','brief-result','brief-status']
    ]) {
        const markup=read('examples/'+slug+'/'+page);
        const js=read('examples/'+slug+'/'+script);
        assert.ok(markup.includes('id="'+form+'" disabled'));
        assert.ok(markup.includes('id="'+result+'" hidden'));
        assert.ok(markup.includes('id="'+status+'"'));
        assert.match(markup,/role="status" aria-atomic="true"/);
        assert.equal((markup.match(/type="button"[^>]*data-clear-demo/g)||[]).length,2);
        assert.match(js,/form\.addEventListener\('input',checkPreview\)/);
        assert.match(js,/form\.addEventListener\('change',checkPreview\)/);
        assert.match(js,/window\.addEventListener\('pageshow',checkPreview\)/);
        assert.match(js,/previewValues !== currentValues\(\)/);
        assert.match(js,/previewFields\.forEach\(field=>field\.textContent = ''\)/);
        assert.match(js,/event\.preventDefault\(\)/);
        assert.doesNotMatch(js,/localStorage|sessionStorage|fetch\(/);
    }
    assert.match(read('examples/roofing/roofing.js'),/replacement:'Our roof is aging/);
    assert.match(read('examples/landscaping/site.js'),/'Front yard':'We would like a welcoming entrance/);
});

test('handoff choices preselect only the independent future-update preference',()=>{
    const html=read('services.html');
    const section=html.match(/<section id="website-handoff"[\s\S]*?<\/section>/)?.[0];
    assert.ok(section);
    assert.match(section,/Domain:[\s\S]*Hosting and tools:[\s\S]*Site files and editing:[\s\S]*Account access:/);
    assert.match(section,/no fixed editing tool, subscription or handoff package/);
    assert.ok(read('index.html').includes('services.html#website-handoff'));
    for (const [key,preference] of [
        ['self','I would like to make my own updates'],
        ['studio','I would like help with updates'],
        ['unsure','I would like to discuss the update options'],
    ]) {
        assert.ok(section.includes('contact.html?updates='+key+'#project-inquiry'));
        const x=setup('?updates='+key);
        assert.equal(x.form.elements.updates.value,key);
        assert.equal(x.form.elements.service.value,'unsure');
        x.details.value='Example: make our business hours easy to find.';
        x.submit();
        assert.equal(x.subject.value,'Website inquiry');
        assert.match(x.text.value,new RegExp('Future updates \\(preference\\): '+preference));
        assert.doesNotMatch(x.text.value,/Domain:|Hosting and tools:|subscription/);
        assert.equal(new URL(x.open.href).searchParams.get('body'),x.text.value);
    }
});

test('future update preference can change or be removed without replacing other inquiry choices',()=>{
    const x=setup('?interest=build&example=roofing&updates=self');
    x.details.value='Example details about our business.';
    x.form.elements.siteStatus.value='new';
    x.submit();
    assert.match(x.text.value,/Future updates \(preference\): I would like to make my own updates/);
    x.form.elements.updates.value='studio';
    x.form.handlers.input();
    assert.equal(x.draft.hidden,true);
    assert.equal(x.details.value,'Example details about our business.');
    x.submit();
    assert.match(x.text.value,/Future updates \(preference\): I would like help with updates/);
    assert.match(x.text.value,/Flourish example I liked: Red Rim Roofing/);
    assert.match(x.text.value,/Website status: No website yet/);
    x.form.elements.updates.value='';
    x.form.handlers.input();
    x.submit();
    assert.doesNotMatch(x.text.value,/Future updates/);
    assert.equal(x.subject.value,'Build a website');
    for (const query of ['','?updates=__proto__','?updates=unknown&recipient=other@example.test']) {
        const other=setup(query);
        assert.equal(other.form.elements.updates.value,'');
        other.form.elements.updates.value='constructor';
        other.details.value='Sample project.';
        other.submit();
        assert.doesNotMatch(other.text.value,/Future updates/);
        assert.equal(new URL(other.open.href).pathname,email);
    }
});

test('studio and concept menus share one disclosure handler and preserve no-script links',()=>{
    const families=[
        ['',760,['index.html','examples.html','services.html','contact.html']],
        ['examples/hedge/',810,['index.html','about.html','bullion.html','faq.html','visit.html','booking.html','owner.html']],
        ['examples/roofing/',740,['index.html','about.html','services.html','estimate.html']],
        ['examples/landscaping/',680,['index.html','about.html','services.html','consultation.html']]
    ];
    for(const [dir,breakpoint,pages] of families) for(const page of pages){
        const markup=read(dir+page);
        const button=markup.match(/<button[^>]*data-menu-breakpoint="(\d+)"[^>]*>/)?.[0];
        assert.ok(button,dir+page);
        assert.ok(button.includes('data-menu-breakpoint="'+breakpoint+'"'));
        assert.match(button,/\bhidden\b/);
        const navId=button.match(/aria-controls="([^"]+)"/)?.[1];
        assert.ok(navId);
        const nav=markup.match(new RegExp('<nav[^>]*id="'+navId+'"[^>]*>'))?.[0];
        assert.ok(nav);
        assert.doesNotMatch(nav,/\bhidden\b/);
        assert.equal((markup.match(new RegExp('src="'+(dir?'\\.\\.\\/\\.\\.\\/':'')+'navigation\\.js"','g'))||[]).length,1);
        assert.doesNotMatch(markup,/src="menu\.js"/);
    }
    const js=read('navigation.js');
    assert.match(js,/compact\.addEventListener\('change', syncMenu\)/);
    assert.match(js,/window\.addEventListener\('pageshow', syncMenu\)/);
    assert.match(js,/document\.addEventListener\('focusin'/);
    assert.match(js,/document\.addEventListener\('pointerdown'/);
    assert.doesNotMatch(read('examples/roofing/roofing.js'),/matchMedia|showMenu/);
    assert.doesNotMatch(read('examples/landscaping/site.js'),/matchMedia|showMenu/);
});

test('customer goal links translate known concept request flows into an editable inquiry',()=>{
    const html=read('examples.html');
    const goals=html.match(/<section id="customer-goals"[\s\S]*?<\/section>/)?.[0];
    assert.ok(goals);
    assert.match(goals,/doesn’t have to be in one of these industries/);
    assert.match(goals,/None of the demos sends a real request/);
    assert.ok(read('index.html').includes('examples.html#customer-goals'));
    for(const [slug,label,aspect,demo] of [
        ['hedge','Hedge Company','Appointment booking','booking.html'],
        ['roofing','Red Rim Roofing','Estimate request','estimate.html'],
        ['landscaping','Juniper & Gravel','Consultation planner','consultation.html']
    ]){
        assert.ok(goals.includes('examples/'+slug+'/'+demo));
        assert.ok(goals.includes('contact.html?example='+slug+'&amp;feature=customer-request#project-inquiry'));
        const x=setup('?example='+slug+'&feature=customer-request&name=ignored');
        assert.equal(x.form.elements.service.value,'unsure');
        assert.equal(x.form.elements.exampleChoice.value,slug);
        assert.equal(x.form.elements.exampleAspect.value,'interaction');
        x.details.value='Example: I run a business in a different industry.';
        x.submit();
        assert.ok(x.text.value.includes('Flourish example I liked: '+label));
        assert.ok(x.text.value.includes('What stood out: '+aspect));
        assert.doesNotMatch(x.text.value,/ignored|Business:|Name:|Target timing:/);
        x.form.elements.exampleAspect.value='style';
        x.form.handlers.input();
        assert.equal(x.draft.hidden,true);
        x.submit();
        assert.match(x.text.value,/What stood out: Visual style and layout/);
        x.form.elements.exampleChoice.value='';
        x.form.handlers.input();
        x.submit();
        assert.doesNotMatch(x.text.value,/Flourish example I liked:|What stood out:/);
    }
    for(const query of ['?feature=customer-request','?example=__proto__&feature=customer-request','?example=roofing&feature=other']){
        const x=setup(query);
        assert.equal(x.form.elements.exampleAspect.value,'');
        x.details.value='Sample business.';
        x.submit();
        assert.doesNotMatch(x.text.value,/What stood out:/);
    }
});
