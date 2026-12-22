import { Module } from '@nestjs/common';
import { ModuleSwitchesController } from './module-switches.controller.js';

/** Tells the web which modules are off (design `docs/design/module-switch.md`). */
@Module({ controllers: [ModuleSwitchesController] })
export class ModuleSwitchesModule {}
