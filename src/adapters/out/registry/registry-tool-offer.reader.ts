import type { ToolOfferReader } from "../../../core/turn/ports/out/tool-offer.reader.ts";
import { registry } from "../../../features/registry.ts";
import type {
  FeatureRepositories,
  FeatureUseCases,
} from "../../../features/types.ts";

/**
 * Asks a feature tool's `offeredIn`; any other tool is offered in every turn.
 * A tool that is `optIn` is offered only where `optedIn` says so.
 */
export class RegistryToolOfferReader implements ToolOfferReader {
  constructor(
    private readonly repositories: FeatureRepositories,
    private readonly optedIn?: (tool: string, agent: string) => boolean,
    private readonly useCases: Partial<FeatureUseCases> = {},
  ) {}

  isOffered(tool: string, turn: { agent: string; thread: string }): boolean {
    const found = registry.tools.get(tool);
    if (found?.optIn && !this.optedIn?.(tool, turn.agent)) return false;
    return found?.offeredIn?.(this.repositories, turn, this.useCases) ?? true;
  }
}
