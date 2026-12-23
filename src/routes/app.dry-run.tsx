import { withVisualEdits } from '../editor/VisualEditBoundary';
import { createFileRoute } from '@tanstack/react-router';
import { DryRunPage } from '../core/features/dry-run/ui/dry-run-page';
export const Route = createFileRoute('/app/dry-run')({ component: withVisualEdits(DryRunPage) });
