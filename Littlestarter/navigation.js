/*
 * Shared responsive navigation for Flourish and all three concept websites.
 * HTML supplies the button, aria-controls (the nav ID), and the compact
 * breakpoint. Each site's CSS still controls its own brand, layout and colors.
 * No JS? The initially hidden button stays hidden and the links stay visible.
 */
(() => {
    document.querySelectorAll('button[data-menu-breakpoint][aria-controls]').forEach(toggle => {
        const nav = document.getElementById(toggle.getAttribute('aria-controls'));
        const width = Number(toggle.dataset.menuBreakpoint);
        if (!nav || !Number.isInteger(width) || width <= 0) return;
        const compact = window.matchMedia('(max-width: ' + width + 'px)');
        const bar = toggle.parentElement; // Shared wrapper contains brand, toggle, nav.
        const open = () => toggle.getAttribute('aria-expanded') === 'true';

        // Native hidden removes links from the visual and keyboard order.
        // aria-expanded is the announcement and the CSS chevron state.
        function setMenu(expanded) {
            const show = compact.matches && expanded;
            toggle.setAttribute('aria-expanded', String(show));
            nav.hidden = compact.matches && !show;
        }

        function syncMenu() {
            const navHadFocus = nav.contains(document.activeElement);
            const toggleHadFocus = document.activeElement === toggle;
            // Reveal the destination before moving focus; never leave focus
            // on a control about to become hidden at the new breakpoint.
            toggle.hidden = !compact.matches;
            if (compact.matches && navHadFocus) toggle.focus({preventScroll:true});
            setMenu(false);
            if (!compact.matches && toggleHadFocus) {
                (nav.querySelector('[aria-current="page"]') || nav.querySelector('a'))?.focus({preventScroll:true});
            }
        }

        function closeMenu(restoreFocus = false) {
            if (!compact.matches || !open()) return;
            if (restoreFocus && nav.contains(document.activeElement)) toggle.focus({preventScroll:true});
            setMenu(false);
        }

        toggle.addEventListener('click', () => setMenu(!open()));
        // Normal links, not an ARIA menubar: Tab follows document order.
        // Escape within this header closes and restores focus to the button.
        bar.addEventListener('keydown', event => {
            if (event.key !== 'Escape' || !open()) return;
            event.preventDefault();
            toggle.focus({preventScroll:true});
            setMenu(false);
        });
        // Outside taps close the disclosure. If a link was focused, it
        // cannot retain focus once hidden; a normal click can then move
        // focus to its own target. Keyboard departure never steals focus.
        document.addEventListener('pointerdown', event => {
            if (!bar.contains(event.target)) closeMenu(true);
        });
        document.addEventListener('focusin', event => {
            if (!bar.contains(event.target)) closeMenu();
        });
        nav.addEventListener('click', event => {
            const link = event.target.closest('a[href]');
            if (!link || !compact.matches || !open()) return;
            // Cross-page links keep normal browser navigation. A same-page
            // fragment can move keyboard focus to its destination directly.
            // Modified clicks/new tabs still keep a visible focus target.
            const url = new URL(link.href, location.href);
            let destination;
            if (!event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey &&
                link.target !== '_blank' && url.origin === location.origin &&
                url.pathname === location.pathname && url.search === location.search && url.hash) {
                try { destination = document.getElementById(decodeURIComponent(url.hash.slice(1))); }
                catch { /* Malformed fragment: leave normal navigation alone. */ }
            }
            if (destination) {
                if (!destination.hasAttribute('tabindex')) destination.tabIndex = -1;
                destination.focus({preventScroll:true});
            }
            closeMenu(true);
        });

        // History restoration must not resurrect an open menu. Breakpoint
        // changes and page restoration use the same focus-safe reset.
        compact.addEventListener('change', syncMenu);
        window.addEventListener('pageshow', syncMenu);
        syncMenu();
    });
})();
