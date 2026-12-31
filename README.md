# Flourish Web Studio: edit the site

Flourish Web Studio is a static site: HTML for content and structure, CSS for layout and appearance, and a little browser JavaScript for interactive controls. There is no framework, package install, or build step. The public site's files live in `Littlestarter/`; this guide and `scripts/` are outside that folder.

## Start here in VS Code

1. Open the **repository folder**, not just an individual HTML file.
2. Open **Terminal → New Terminal**. From the repo root run:

~~~bash
python -m http.server 8000 --bind 127.0.0.1 --directory Littlestarter
~~~

On Windows, if `python` is not recognized, try `py -m http.server 8000 --bind 127.0.0.1 --directory Littlestarter`. If you already use Live Server, you can instead open `Littlestarter/index.html` with that extension. With the Python server, visit `http://localhost:8000/`. Save edits and refresh. Use `Ctrl+C` in the terminal to stop the server. Serving all pages from one local address also keeps the Hedge booking demo's storage consistent between pages.

## File map

| Where | What to edit |
| --- | --- |
| `Littlestarter/index.html` | Home hero, homepage example cards, email/phone boxes, service summaries |
| `Littlestarter/examples.html` | Full Examples gallery, introductions, and call to action |
| `Littlestarter/services.html` | Full Flourish Web Studio service descriptions |
| `Littlestarter/contact.html` | Flourish Web Studio contact details and invitation to get in touch |
| `Littlestarter/portfolio.html` | Old bookmark compatibility only; redirects to Examples |
| `Littlestarter/style.css` | Shared colors, navbar, hero gradients, contact and service layout, footer |
| `Littlestarter/examples.css` | Card layout, image cropping, gallery columns, and Examples section |
| `Littlestarter/navigation.js` | Shared menu visibility and keyboard focus for the studio and all concept pages |
| `Littlestarter/images/` | Flourish Web Studio artwork; `grand-valley.webp` is the landscape hero, `flourish-wordmark.webp` the navbar wordmark and `flourish-mark.webp` the favicon |
| `Littlestarter/examples/hedge/` | Unofficial Hedge redesign: Home, Bullion, About, FAQ, Visit, and booking/owner demo |
| `Littlestarter/examples/roofing/` | Fictional Red Rim Roofing: Home, Services, About, and estimate demo |
| `Littlestarter/examples/landscaping/` | Fictional Juniper & Gravel: Home, Services, About, and consultation demo |

The three concept sites are self-contained. Each has its own HTML, CSS, menu code, and imagery; changing the Flourish Web Studio palette won't recolor them. Within a folder, `href="about.html"` opens that concept's About page. `href="../../examples.html"` goes up two folders to the Flourish Web Studio gallery.

## Edit or add a concept

**To edit an existing concept**, open its folder and change the page you want, such as `examples/hedge/about.html`. Edit its local stylesheet for its appearance. To update what visitors see *before* clicking into it, find that project's name inside `.example-grid` in both `Littlestarter/index.html` and `Littlestarter/examples.html`.

**To add a concept**, create a lowercase folder like `Littlestarter/examples/coffee-shop/`. A good starting point is a copy of a fictional site's Home, About, and Services pages and that site's stylesheet and menu script. Rename the business and page titles, replace the copied words and imagery, and remove links to any pages you aren't keeping. Keep a visible concept label and the link back to `../../examples.html`. If the concept has an inquiry route, add its lowercase slug and display name to the allowed example list in `Littlestarter/inquiry.js`, then mirror the studio inquiry link in its concept strip on each page. That link carries only the fixed slug, not any demo form details. Use only imagery you own or have permission to use. For the gallery, aim for a wide, optimized WebP with enough margin for a little cropping.

Add one complete article inside `.example-grid` in **both** Flourish Web Studio pages. Each card has two links to the concept homepage (photo and Explore), plus an optional direct link to a working demo within the same folder. Update all applicable links:

~~~html
<article class="example-card">
    <a class="example-preview" href="examples/coffee-shop/index.html"
       aria-label="Explore Mesa Coffee">
        <img src="examples/coffee-shop/hero.webp"
             alt="Morning light across a coffee shop counter"
             loading="lazy" decoding="async">
    </a>
    <div class="example-copy">
        <p class="example-label">Fictional concept · Food and drink</p>
        <h3>Mesa Coffee</h3>
        <p>A concept that helps visitors find the menu, hours, and location.</p>
        <div class="example-actions">
            <a class="example-link" href="examples/coffee-shop/index.html"
               aria-label="Open Mesa Coffee concept">Explore concept</a>
            <!-- If you build an actual interactive demo, add an example-demo-link here. -->
        </div>
    </div>
</article>
~~~

A fourth card wraps to the next row automatically. The gallery is three columns wide, two at **920px** or below, and one at **560px** or below. Change those queries in `examples.css` if you want a different arrangement. To move a card, move the whole `<article>` rather than rearranging its inner tags. Home and Examples deliberately use ordinary HTML rather than a script or generator so that their content works even with JavaScript turned off. The tradeoff is updating the card in both places.

## Adjust the photo and gradients

In `style.css`, search for `--hero-image` and then `LANDSCAPE ART DIRECTION`. The hero declaration draws the gradient first (on top) and the image second (behind it):

~~~css
background:
    linear-gradient(90deg, rgba(var(--hero-overlay-rgb), 0.82),
        rgba(var(--hero-overlay-rgb), 0.42) 50%, transparent 82%),
    var(--hero-image) var(--hero-position-desktop) / cover no-repeat;
~~~

- **Change the picture:** put the file in `Littlestarter/images/` and update `--hero-image`. The relative path is from `style.css`, not from whatever page you are looking at.
- **Move the visible crop:** change `--hero-position-desktop` or `--hero-position-mobile`. For example, `76% center` favors the right side and centers vertically. `cover` fills the hero while keeping the image proportions, so some of the photo can fall outside the visible box.
- **Darken or lighten:** in `rgba(var(--hero-overlay-rgb), 0.82)`, the last number is opacity: `0` is fully clear and `1` is fully opaque. Try `0.90` on the left for brighter photos. A percentage such as `50%` is the position along the gradient, not the opacity.
- **Change the angle:** `90deg` goes left to right; `180deg` goes top to bottom. The phone rule below the desktop rule uses a vertical overlay and a different crop. Check the heading and both links at phone and desktop widths after every change.

The landscape is shared by the Flourish Web Studio Home, Services, and Contact heroes. The Examples page uses a different introduction without the landscape. The concept projects each have separate hero styles.

## Change a navbar or learn the selectors

For Flourish Web Studio, change the link list in **Home, Examples, Services, and Contact**. Each page marks only its own link with `aria-current="page"`. The Menu button's `aria-controls="primary-nav"` points to `<nav id="primary-nav">`. The button starts hidden and the links start visible, so navigation still works without JavaScript. On a small screen, the script shows the button, toggles the nav's `hidden` attribute and updates `aria-expanded`. Escape closes it and returns focus to the button.

- **Spacing:** start with `--nav-padding-y` and `--nav-hit-area` near the top of `style.css`. The navbar can look slim without shrinking the link targets below the current 44px.
- **Breakpoint:** Flourish Web Studio's small menu switches at **760px** in `style.css` and the Menu button’s `data-menu-breakpoint="760"` on each studio page. Change those together. The hero-art query is separate; change it only when the picture should switch.
- **Concept navbars:** Hedge's `hedge.css` uses **810px**; Red Rim's `roofing.css` uses **740px**; Juniper & Gravel's `style.css` uses **680px**. Each concept's HTML Menu button has the matching `data-menu-breakpoint` value and `aria-controls` points at that page's nav ID. Concept pages load the common `../../navigation.js`; each keeps its own CSS. No JavaScript is needed to access the links. Keep the wrapper around brand, toggle and nav, and keep the toggle initially hidden. `roofing.js` and `site.js` now only enhance their demo forms.

| Selector you’ll see | What it means in this site |
| --- | --- |
| `.site-nav a:hover` | A link *inside* `.site-nav` while the pointer is over it. |
| `a:focus-visible` | A link with visible focus, commonly when you Tab to it. Keep a focus ring even if you redesign hover. |
| `.menu-toggle::after` | A CSS-generated box after the button's contents. Its two borders and rotation make the chevron. `content: ""` creates the box. |
| `.menu-toggle[aria-expanded="true"]::after` | Same chevron, but only when the button's expanded attribute is true. No extra icon file needed. |
| `.site-nav a[aria-current="page"]` | The nav link with the active-page attribute in the HTML. Square brackets mean an attribute selector, not a pseudo-class. |
| `.example-intro p:not(.example-label)` | Paragraphs inside the intro except those with the label class. |
| `nav a:last-child` | A link that is its parent's final element child. Used for the landscaping consultation CTA, so order matters. |
| `.panel :is(input,select,textarea)` | Match any of these controls inside a Hedge demo panel without repeating `.panel` three times. |
| `.companion:has(.receipt[hidden])` | Match the booking panel when it contains a hidden receipt; this affects its mobile ordering. |
| `body > main` | The `main` that is an immediate child of `body`. It grows to fill extra height, keeping the footer at the bottom on short pages without pinning it over content. |

**Try it:** right-click the hero heading and choose **Inspect**. Select the outer `.landscape-hero` and toggle the gradient off and back on. Change one opacity value, then check phone width. Next inspect the Menu button. Click it and watch `aria-expanded` and `hidden` change. DevTools experiments are temporary; repeat only the changes you want to keep in VS Code.

## How the demos work

- **Hedge:** `booking.html` and `owner.html` use `appointments.js` and `appointments.css`. The customer view creates a pending request. The owner view reads that same browser-local data, so it can change the status, reschedule, add a note, or block a time. To start over, clear this site's storage in your browser. Different browsers and the public and local URLs keep separate data. It is not an authenticated owner login, and no appointments or notifications are sent.
- **Red Rim:** `services.html` can open `estimate.html?service=replacement` with a valid option preselected. `roofing.js` fills sample details and renders a local request preview, without submitting or saving data.
- **Juniper & Gravel:** `site.js` turns the inputs in `consultation.html` into an on-screen project brief. It never sends the brief or stores it.

## Before you commit

1. Run `python scripts/check_site.py` (or `py scripts/check_site.py` on Windows) from the repo root. It checks local HTML links, images, fragment IDs, stylesheet URLs, and whether the two galleries point to the same examples. It does not test external links or replace opening the site in a browser.
2. Click **Home → Examples → each concept → Back to Flourish Web Studio Examples**. Verify the photos load, menus open and close, and the highlighted tab matches the current page.
3. Test a phone-sized window. Tab through the links, open the menu with Enter, and close it with Escape. Check the hero text and footer on a short and a long page.
4. If you change a demo, run it with fictional input. For Hedge, open the owner view in the same browser and confirm the request status changes in the customer view.

Keep unfinished work on a branch. Changes to `main` can deploy to the public site.
