import { StrictMode, startTransition } from 'react';
import { hydrateRoot } from 'react-dom/client';
import { StartClient } from '@tanstack/react-start/client';
import { createRecoverableErrorHandler } from './base/hydration/report';
import { recordTypedBeforeHydration } from './core/app/client/ui/typed-before-hydration';

// Preserve Start's client entry and report recovery in the nearest hydration
// unit. The root route still owns compiled visual edits and its lifecycle.
// What was typed while the scripts loaded is recorded first: hydration does not keep it.
recordTypedBeforeHydration(document);
startTransition(() => {
  hydrateRoot(document, <StrictMode><StartClient /></StrictMode>, {
    onRecoverableError: createRecoverableErrorHandler(),
  });
});
