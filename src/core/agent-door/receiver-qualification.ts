import type { ReceiverQualification } from '../../../modules/agent-door/index.ts';
import { deploymentHealth } from '../../base/deployment-health';
import type { AppBindings } from '../app/types';

/** Match the same serving Worker identity Lamp reports to the paired owner challenge.
 * Base checks it against the operator-provisioned enrollment in this installation's D1. */
export function lampReceiverQualification(bindings: AppBindings): ReceiverQualification {
  const { deployment } = deploymentHealth(bindings);
  // Keep qualification required even when the deploy omitted its identity. Empty
  // fields cannot match a valid enrollment in Base.
  return {
    deployment: {
      source_sha: deployment.sourceSha ?? '',
      fingerprint: deployment.fingerprint ?? '',
      version_id: deployment.versionId ?? '',
    },
  };
}
