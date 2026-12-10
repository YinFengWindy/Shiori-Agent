# 移除宿主通用插件配置

Windows 和移动端的插件管理列表只负责详情、启停、信任与安装包管理。Windows 插件需要设置页面时，自行提供 `settingsSection.kind = "component"`。账号配置仍从对应角色的账号页进入。

删除宿主根据 `config_model` 生成的配置表单、自动注册和公开的配置编辑接口。`config_model` 继续用于插件配置的默认值与校验，已有配置值沿用原来的存储。SDK 4.2 移除 `settingsSection.kind = "schema"`。此前使用该声明的插件可通过自有设置组件和 `host.config` 提供编辑入口。
