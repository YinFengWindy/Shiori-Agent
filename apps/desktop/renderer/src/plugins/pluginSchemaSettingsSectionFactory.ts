import { createElement, lazy, type ComponentType } from "react";
import type { StandaloneSettingsSectionProps } from "@yinfengwindy/shiori-sdk";

type NativeSchemaBinding = Readonly<{ pluginId: string; candidateRef?: string | null }>;
const schemaBindings = new WeakMap<object, NativeSchemaBinding>();

/**
 * The schema form loads on first use. Besides keeping it out of the startup
 * bundle path, this keeps the plugin enabled-state store (which auto-registers
 * these pages) free of a static dependency on form controls: Base UI picks
 * DOM-dependent implementations when its modules are first evaluated.
 */
const LazyPluginSchemaSettingsSection = lazy(() => import("./PluginSchemaSettingsSection")
  .then((module) => ({ default: module.PluginSchemaSettingsSection })));

/** Binds a plugin id into a settings.subsection-compatible component (registry entry shape). */
export function createPluginSchemaSettingsSection(pluginId: string, candidateRef?: string | null) {
  function BoundPluginSchemaSettingsSection() {
    return createElement(LazyPluginSchemaSettingsSection, { pluginId });
  }
  schemaBindings.set(BoundPluginSchemaSettingsSection, Object.freeze({ pluginId, ...(candidateRef === undefined ? {} : { candidateRef }) }));
  return BoundPluginSchemaSettingsSection;
}

/** A native auto form carries its real private record; SDK declarations resolve at first navigation. */
export function pluginSchemaSettingsBinding(component: ComponentType<StandaloneSettingsSectionProps>): NativeSchemaBinding | undefined {
  return schemaBindings.get(component);
}
