# Lamp 1.11.75

Lamp now requires a fresh destination owner confirmation after a technical restore. The retained page and existing owner session remain available.

### Upgrading from 1.11.74

Use rer 0.2.194 and apply `0102_local_mail_authority.sql` and `0103_terminal_link_authority.sql` in order before starting the updated Worker.

Signed .74 641019d561c3ff93ee5a7cf797c33e1d8e26a458 is qualified for serving and owner access only on the same D1/R2, original installation settings and signing secrets, applied 0102/0103 and ledgers.

On .74, hold technical backup/export and restore, sender qualification, and every operation relying on installation-local owner-mail authority. Its exporter carries proof rows and its .192 sender accepts older evidence. Resume those workflows on a qualified forward release after fresh destination confirmation and a successful sender check.
