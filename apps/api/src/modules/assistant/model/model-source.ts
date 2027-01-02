/**
 * The model the assistant asks, if the installation has one. Without one the assistant says so and
 * nothing is sent anywhere.
 */
import type { AssistantModelPort } from './model.port.js';

export class AssistantModelSource {
  private model: AssistantModelPort | null = null;

  current(): AssistantModelPort | null {
    return this.model;
  }

  use(model: AssistantModelPort | null): void {
    this.model = model;
  }
}
