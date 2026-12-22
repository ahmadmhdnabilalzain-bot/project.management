import { Controller, Header, Inject } from '@nestjs/common';
import {
  disabledModulesRoute,
  type DisabledModulesResponse,
  type ModuleSwitches,
} from '@pm/contracts';
import { Public } from '../../platform/authz/public.decorator.js';
import { Route } from '../../platform/http/route.decorator.js';
import { MODULE_SWITCHES } from '../../platform/modules/module-switches.token.js';

@Controller()
export class ModuleSwitchesController {
  constructor(@Inject(MODULE_SWITCHES) private readonly switches: ModuleSwitches) {}

  @Route(disabledModulesRoute)
  @Public()
  @Header('cache-control', 'public, max-age=60')
  getDisabledModules(): DisabledModulesResponse {
    return { disabled: [...this.switches.disabled] };
  }
}
