-- Named groups already have a page position. An ungrouped component without
-- an explicit position follows the groups in its existing component order.
ALTER TABLE components ADD COLUMN page_order INTEGER CHECK (page_order IS NULL OR page_order >= 0);
