# Lamp 1.11.80

Lamp 1.11.80 deploys to Cloudflare's free workers.dev addresses with only a Cloudflare account and API key. With `LAMP_HOSTING=workers-dev`, the deploy derives `LAMP_APP_HOST` and `LAMP_PAGE_HOST` from the two Worker names and the account's workers.dev subdomain, which it reads with the deploy key. Hosts you set still win. A dry run without a key says which addresses the real deploy will derive instead of asking for them. Lamp now pins rer 0.2.208.

### Upgrading from 1.11.77

No migrations; the app itself is unchanged. An existing installation can keep the hosts in its input file. On workers.dev they may now be left unset; the derived hosts are the ones the installation already uses.
