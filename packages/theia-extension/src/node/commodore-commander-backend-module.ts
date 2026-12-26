import { ULTIMATE_TYPE } from '../common/ultimate-launch';
import { ConnectionHandler, RpcConnectionHandler } from '@theia/core/lib/common';
import { BackendApplicationContribution } from '@theia/core/lib/node/backend-application';
import { ContainerModule } from '@theia/core/shared/inversify';
import { DebugAdapterContribution } from '@theia/debug/lib/common/debug-model';

import {
  KickAssemblerBuildServicePath,
  type KickAssemblerBuildClient
} from '../common/kick-assembler-build-service';
import {
  CommodorePrgServicePath
} from '../common/commodore-prg-service';
import {
  SidScoreRuntimeServicePath,
  type SidScoreRuntimeClient
} from '../common/sidscore-runtime-service';
import {
  CommodoreViceEmbedServicePath,
  type CommodoreViceEmbedClient
} from '../common/commodore-vice-embed-service';
import { CommodorePrgServiceImpl } from './commodore-prg-service-impl';
import { KickAssemblerBuildServiceImpl } from './kick-assembler-build-service-impl';
import { SidScoreRuntimeServiceImpl } from './sidscore-runtime-service-impl';
import { CommodoreViceDebugAdapterContribution } from './commodore-vice-debug-adapter-contribution';
import { CommodoreViceEmbedServiceImpl } from './commodore-vice-embed-service-impl';
import { UltimateServicePath } from '../common/ultimate-service';
import { UltimateServiceImpl } from './ultimate-service-impl';
import { RuntimeSetupServicePath } from '../common/runtime-setup-service';
import { RuntimeSetupServiceImpl } from './runtime-setup-service-impl';

export default new ContainerModule((bind) => {
  bind(UltimateServiceImpl).toSelf().inSingletonScope();
  bind(BackendApplicationContribution).toService(UltimateServiceImpl);
  bind(ConnectionHandler).toDynamicValue(context =>
    new RpcConnectionHandler(UltimateServicePath, () => context.container.get(UltimateServiceImpl))
  ).inSingletonScope();
  bind(RuntimeSetupServiceImpl).toSelf().inSingletonScope();
  bind(ConnectionHandler).toDynamicValue(context =>
    new RpcConnectionHandler(RuntimeSetupServicePath, () => context.container.get(RuntimeSetupServiceImpl))
  ).inSingletonScope();
  bind(CommodorePrgServiceImpl).toSelf().inSingletonScope();
  bind(KickAssemblerBuildServiceImpl).toSelf().inSingletonScope();
  // Each window owns its SRAP player, callback target and telemetry queue.
  // Only the shutdown hook is shared across frontend connections.
  const players = new Set<SidScoreRuntimeServiceImpl>();
  bind(SidScoreRuntimeServiceImpl).toSelf().inTransientScope();
  bind(BackendApplicationContribution).toConstantValue({
    onStop: () => {
      for (const player of players) player.dispose();
      players.clear();
    }
  });
  bind(CommodoreViceEmbedServiceImpl).toSelf().inSingletonScope();
  bind(BackendApplicationContribution).toService(CommodoreViceEmbedServiceImpl);
  bind(CommodoreViceDebugAdapterContribution).toSelf().inSingletonScope();
  bind(DebugAdapterContribution).toService(CommodoreViceDebugAdapterContribution);
  // Advertise a launch configuration to Theia's picker. The frontend handles
  // Run Without Debugging and never opens a DAP connection for this type.
  bind(DebugAdapterContribution).toConstantValue({
    type: ULTIMATE_TYPE,
    label: 'C64 Ultimate (run only)',
    getSchemaAttributes: () => [{
      type: 'object', required: ['type', 'name', 'request', 'program', 'device'],
      properties: {
        type: { enum: [ULTIMATE_TYPE] }, request: { enum: ['launch'] },
        name: { type: 'string' },
        program: { type: 'string', description: 'Workspace-relative path to the KickAssembler runProgram.' },
        device: { type: 'string', description: 'Device ID from C64 Ultimate user settings.' }
      }
    }]
  });
  bind(ConnectionHandler)
    .toDynamicValue((context) =>
      new RpcConnectionHandler<KickAssemblerBuildClient>(
        KickAssemblerBuildServicePath,
        (client) => {
          const service = context.container.get(KickAssemblerBuildServiceImpl);
          service.setClient(client);
          return service;
        }
      )
    )
    .inSingletonScope();
  bind(ConnectionHandler)
    .toDynamicValue((context) =>
      new RpcConnectionHandler(
        CommodorePrgServicePath,
        () => context.container.get(CommodorePrgServiceImpl)
      )
    )
    .inSingletonScope();
  bind(ConnectionHandler)
    .toDynamicValue((context) =>
      new RpcConnectionHandler<SidScoreRuntimeClient>(
        SidScoreRuntimeServicePath,
        (client) => {
          const service = context.container.get(SidScoreRuntimeServiceImpl);
          players.add(service);
          service.setClient(client, () => players.delete(service));
          return service;
        }
      )
    )
    .inSingletonScope();
  bind(ConnectionHandler)
    .toDynamicValue((context) =>
      new RpcConnectionHandler<CommodoreViceEmbedClient>(
        CommodoreViceEmbedServicePath,
        (client) => {
          const service = context.container.get(CommodoreViceEmbedServiceImpl);
          service.setClient(client);
          return service;
        }
      )
    )
    .inSingletonScope();
});
