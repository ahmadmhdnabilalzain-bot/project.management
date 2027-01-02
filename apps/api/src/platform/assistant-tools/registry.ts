/**
 * Where each module that owns records puts its tools at start-up. A module may not import another
 * one it does not require, so the assistant knows only this list.
 */
import { Global, Module } from '@nestjs/common';
import type { AssistantTool } from './tool.js';

export class AssistantTools {
  private readonly tools = new Map<string, AssistantTool>();

  register(tool: AssistantTool): void {
    if (this.tools.has(tool.name)) {
      throw new Error(`An assistant tool "${tool.name}" is already registered.`);
    }
    this.tools.set(tool.name, tool);
  }

  all(): AssistantTool[] {
    return [...this.tools.values()];
  }
}

@Global()
@Module({
  providers: [{ provide: AssistantTools, useFactory: () => new AssistantTools() }],
  exports: [AssistantTools],
})
export class AssistantToolsModule {}
