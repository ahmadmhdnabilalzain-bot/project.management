<#-- One frame for every page of the demo realm, so that none looks like a default Keycloak page. -->
<#macro registrationLayout bodyClass="" displayInfo=false displayMessage=true displayRequiredFields=false showAnotherWayIfPresent=true>
<#assign language = (locale.currentLanguageTag)!"en">
<!DOCTYPE html>
<html lang="${language}" dir="${(language == "ar")?then("rtl", "ltr")}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex, nofollow">
  <title>MubinFlow – ${msg("demoProduct")}</title>
  <link rel="icon" href="${url.resourcesPath}/img/favicon.svg" type="image/svg+xml">
  <#if properties.styles?has_content>
    <#list properties.styles?split(" ") as style><link rel="stylesheet" href="${url.resourcesPath}/${style}"></#list>
  </#if>
</head>
<body class="${bodyClass}">
  <header class="bar">
    <span class="banner">${msg("demoBanner")}</span>
    <#if locale?? && locale.supported?size gt 1>
      <nav class="languages">
        <#list locale.supported as other>
          <#if other.languageTag != language>
            <a href="${other.url}" hreflang="${other.languageTag}" lang="${other.languageTag}">${(other.languageTag == "ar")?then("العربية", "English")}</a>
          </#if>
        </#list>
      </nav>
    </#if>
  </header>
  <main>
    <div class="brand">
      <img class="ink" src="${url.resourcesPath}/img/mubinflow-wordmark-ink.svg" alt="MubinFlow">
      <img class="paper" src="${url.resourcesPath}/img/mubinflow-wordmark-paper.svg" alt="MubinFlow">
      <span class="dash" aria-hidden="true">–</span>
      <span class="product">${msg("demoProduct")}</span>
    </div>
    <h1><#nested "header"></h1>
    <#if displayMessage && message?has_content && (message.type != "warning" || !isAppInitiatedAction??)>
      <p class="message ${message.type}" role="alert">${kcSanitize(message.summary)?no_esc}</p>
    </#if>
    <#nested "form">
    <#if displayInfo><div class="info"><#nested "info"></div></#if>
  </main>
</body>
</html>
</#macro>
