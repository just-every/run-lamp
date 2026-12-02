# Lamp 1.11.65

- A company’s agent can finish Lamp setup with the owner identity, page profile and components in its answers file. Customers can read the published page and the owner can sign straight into Overview. Set `LAMP_FIRST_RUN` to `review` to review the page in the browser.

### Upgrading from 1.11.64

Completed installations retain their existing owner, page and components. For unfinished installations, rerun setup with the original active owner and the company's component names, then check the published page and open the owner's private entry. This change adds no database migrations.
