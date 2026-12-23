<#-- A card per person instead of the form. Each card is the ordinary login form, filled in. -->
<#import "template.ftl" as layout>
<#-- Set when the person is already known: the product asks again before a signature. -->
<#assign again = usernameHidden??>
<#assign people = properties.demoPeople?split(",")>
<#assign signedIn = "">
<#if again>
  <#list people as who>
    <#if (auth.attemptedUsername!"") == properties["demoEmail." + who]><#assign signedIn = who></#if>
  </#list>
</#if>

<#macro person who>
  <span class="avatar avatar-${who}" aria-hidden="true">${msg("demoInitials." + who)}</span>
  <span class="who">
    <span class="side">${msg("demoSide." + who)}</span>
    <span class="name"><bdi>${msg("demoName." + who)}</bdi></span>
    <span class="company">${msg("demoCompany." + who)}</span>
  </span>
  <span class="does">${msg("demoDoes." + who)}</span>
</#macro>

<#macro fields who>
  <input type="hidden" name="username" value="${properties["demoEmail." + who]}">
  <input type="hidden" name="password" value="${properties["demoPassword." + who]}">
</#macro>

<#macro choices group>
  <ul class="people">
    <#list properties["demoGroup." + group]?split(",") as who>
      <li>
        <form method="post" action="${url.loginAction}">
          <@fields who />
          <button type="submit" class="person" data-person="${who}"><@person who /></button>
        </form>
      </li>
    </#list>
  </ul>
</#macro>

<@layout.registrationLayout bodyClass=again?then("again", "choose") displayMessage=!messagesPerField.existsError("username", "password"); section>
  <#if section = "header">
    ${msg(again?then("demoConfirmTitle", "demoChooseTitle"))}
  <#elseif section = "form">
    <p class="lead">${msg(again?then("demoConfirmBody", "demoChooseBody"))}</p>
    <#if messagesPerField.existsError("username", "password")>
      <p class="message error" role="alert">${kcSanitize(messagesPerField.getFirstError("username", "password"))?no_esc}</p>
    </#if>
    <#if !again>
      <div class="sides">
        <#list properties.demoMain?split(",") as group>
          <section class="side-group">
            <h2>${msg("demoGroupTitle." + group)}</h2>
            <@choices group />
          </section>
        </#list>
      </div>
      <section class="others">
        <h2>${msg("demoGroupTitle.contractor")}</h2>
        <@choices "contractor" />
        <p class="note">${msg("demoSubcontractors")}</p>
      </section>
    <#elseif signedIn?has_content>
      <form method="post" action="${url.loginAction}" class="confirm">
        <@fields signedIn />
        <div class="person" data-person="${signedIn}"><@person signedIn /></div>
        <button type="submit" class="primary" autofocus>${msg("demoConfirmButton", msg("demoName." + signedIn))}</button>
      </form>
    <#else>
      <p class="message error" role="alert">${msg("demoUnknownPerson")}</p>
    </#if>
  </#if>
</@layout.registrationLayout>
