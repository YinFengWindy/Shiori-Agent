"""Method registration for actual instance, plugin and diagnostic owners."""

from .base import ClientDTO
from .instance_common import (
    InstanceOperationRequest,
    InstanceOperationResult,
    InstanceApplied,
)
from . import access as access
from . import plugins as plugins
from . import plugin_config as config
from . import diagnostics as diagnostics
from . import instance as instance

INSTANCE_REQUEST_MODELS = {
    "instance.info": ClientDTO,
    "remote.status": ClientDTO,
    "remote.configure": access.RemoteConfigureRequest,
    "remote.pairing.create": InstanceOperationRequest,
    "remote.devices.revoke": access.RemoteRevokeRequest,
    "remote.check": access.RemoteCheckRequest,
    "remote.operation": InstanceOperationRequest,
    "plugins.catalog": ClientDTO,
    "plugins.enable": plugins.PluginEnableRequest,
    "plugins.trust.confirm": plugins.PluginTrustRequest,
    "plugins.operation": InstanceOperationRequest,
    "plugins.packages.preview": plugins.PackagePreviewRequest,
    "plugins.packages.describe": plugins.PackageDescribeRequest,
    "plugins.packages.confirm": plugins.PackageConfirmRequest,
    "plugins.packages.cancel": plugins.PackageCancelRequest,
    "plugins.packages.uninstall": plugins.PackageUninstallRequest,
    "plugin.config.read": config.PluginConfigRead,
    "plugin.config.patch": config.PluginConfigPatch,
    "plugin.config.operation": InstanceOperationRequest,
    "diagnostics.export": diagnostics.DiagnosticExportRequest,
    "diagnostics.operation": InstanceOperationRequest,
    "diagnostics.release": diagnostics.DiagnosticReleaseRequest,
    "instance.host.status": instance.HostTarget,
    "instance.host.update.check": instance.HostOperationRequest,
    "instance.host.prepare": instance.HostPrepareRequest,
    "instance.host.backend.restart": instance.HostExecuteRequest,
    "instance.host.application.relaunch": instance.HostExecuteRequest,
    "instance.host.update.install": instance.HostInstallRequest,
    "instance.host.operation": instance.HostOperationLookup,
}

INSTANCE_RESPONSE_MODELS = {
    "instance.info": instance.ClientInstanceInfo,
    "remote.status": access.ClientRemoteStatus,
    "remote.configure": access.ClientRemoteApplied,
    "remote.pairing.create": access.ClientRemotePairing,
    "remote.devices.revoke": access.ClientRemoteApplied,
    "remote.check": access.ClientRemoteCheck,
    "remote.operation": access.ClientRemoteOperation,
    "plugins.catalog": plugins.ClientPluginCatalog,
    "plugins.enable": plugins.ClientPluginApplied,
    "plugins.trust.confirm": plugins.ClientPluginApplied,
    "plugins.operation": plugins.ClientPluginOperation,
    "plugins.packages.preview": plugins.ClientPackagePrepared,
    "plugins.packages.describe": plugins.ClientPackageStatus,
    "plugins.packages.confirm": plugins.ClientPackageAccepted,
    "plugins.packages.cancel": plugins.ClientPackageCancelled,
    "plugins.packages.uninstall": plugins.ClientPackageAccepted,
    "plugin.config.read": config.ClientPluginConfigSnapshot,
    "plugin.config.patch": InstanceApplied,
    "plugin.config.operation": InstanceOperationResult,
    "diagnostics.export": diagnostics.ClientDiagnosticExport,
    "diagnostics.operation": diagnostics.ClientDiagnosticOperation,
    "diagnostics.release": diagnostics.ClientDiagnosticReleased,
    "instance.host.status": instance.ClientHostStatus,
    "instance.host.update.check": instance.ClientHostStatus,
    "instance.host.prepare": instance.ClientHostConfirmation,
    "instance.host.backend.restart": instance.ClientHostOutcome,
    "instance.host.application.relaunch": instance.ClientHostOutcome,
    "instance.host.update.install": instance.ClientHostOutcome,
    "instance.host.operation": instance.ClientHostOutcome,
}

INSTANCE_EVENT_MODELS = {
    "remote.updated": access.ClientRemoteUpdated,
    "remote.pairing.updated": access.ClientRemotePairingUpdated,
    "plugins.catalog.updated": plugins.ClientPluginCatalogUpdated,
    "plugin.config.updated": config.ClientPluginConfigUpdated,
    "instance.host.updated": instance.ClientHostUpdated,
}

PRIVATE_INSTANCE_MODELS = {
    "plugin.config.patchLocal": config.PluginConfigPatchLocal,
    "resources.borrowLocal": diagnostics.ResourceBorrowLocalRequest,
    "resources.releaseLocal": diagnostics.ResourceReleaseLocalRequest,
}

PRIVATE_INSTANCE_RESULTS = {
    "plugin.config.patchLocal": config.PluginConfigLocalResult,
    "resources.borrowLocal": diagnostics.ClientLocalBorrow,
    "resources.releaseLocal": diagnostics.ClientLocalBorrowReleased,
}
