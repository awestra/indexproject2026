# Mobile and accessibility verification

Run npm start, then open the site in Chrome DevTools device mode. Test widths 320, 360, 390, 768 and 1440 CSS pixels.

- No horizontal page scrolling; brand and mobile menu fit.
- Open the menu using keyboard or touch; Escape closes it and returns focus.
- Tab through the page; focus is visible, including dark sections and carousel.
- Select carousel photos with Enter; focus stays on the selected button. Pause stops rotation. Reduced-motion preference starts paused.
- Contact form stacks on narrow screens; labels remain visible and controls have large touch targets.
- Choose Donate and University support types; conditional fields appear and remain usable.
- Confirm page images have meaningful alternative text (decorative logo uses empty alt alongside its text label).
- Try at 200% zoom and with a screen reader. Run an accessibility audit and address remaining findings.
- Verify successful form submission with the configured PostgreSQL database.

Automated backend unit tests are separate from these manual UI checks.
