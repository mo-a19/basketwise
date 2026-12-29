# To do

## Move to Python

See [PROGRESS.md](PROGRESS.md).

## Before launch: client decisions

- [ ] Choose a data source. Ask BasketScout for written consent, and get quotes from Yappman, Brandbank and Assosia.
- [ ] Confirm the two supermarkets. Yappman's weekly files cover Sainsbury's and Asda, not Tesco.
- [ ] Take legal advice on data use, the extension and price claims.
- [ ] Check the name, or choose another.

## Before launch: work

- [ ] Connect the chosen provider and test it with real data. Review the match thresholds against a real catalogue.
- [ ] Test search and price updates at full catalogue size.
- [ ] Run the Docker build and the CI workflow.
- [ ] Add `ANTHROPIC_API_KEY` and try the AI list with 20 or so real notes before showing it to anyone.
- [ ] Send real email through SMTP.
- [ ] Try the extension by hand on both supermarket sites.
- [ ] Set `COMPANY_NAME`, `COMPANY_ADDRESS`, `COMPANY_NUMBER` and `CONTACT_EMAIL` for the website, so the policies stop showing as drafts.
- [ ] Have a solicitor check the terms, privacy, cookies and returns pages. They assume the law of England and Wales and a minimum age of 16.
- [ ] Commission an accessibility audit, then update the accessibility page.
- [ ] Add extension icons and Chrome Web Store text.
- [ ] Set up monitoring, backups and an alert for failed price updates.

## Later

- [ ] Remove old logs and price history on a schedule.
- [ ] Edit product descriptions in the admin page. The API already allows it.
- [ ] Offers that combine different products.
- [ ] Price alerts.
- [ ] A shared rate-limit store, before running a second API process.
- [ ] Automatic add-to-basket, only for a store that agrees in writing.
