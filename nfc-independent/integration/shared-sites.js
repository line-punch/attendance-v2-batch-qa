'use strict';
// Candidate only. Trusted server configuration supplies the physical tag's
// member sites. No browser-provided company, coordinates or distance is used.
var NfcSharedSites = (function () {
  function resolve(employee, tag, sites) {
    if (!employee || employee.active !== true || !employee.employeeId || !employee.company) throw Error('EMPLOYEE_DISABLED');
    if (!tag || tag.enabled !== true || !Array.isArray(tag.siteCodes) || !tag.siteCodes.length ||
        tag.siteCodes.some(code => typeof code !== 'string' || !code) || new Set(tag.siteCodes).size !== tag.siteCodes.length) throw Error('TAG_SITE_CONFIG_INVALID');
    if (!Array.isArray(sites) || sites.some(site => !site || !site.code || typeof site.name !== 'string' || typeof site.company !== 'string') ||
        new Set(sites.map(site => site.code)).size !== sites.length || tag.siteCodes.some(code => !sites.some(site => site.code === code))) throw Error('SITE_CONFIG_INVALID');
    const allowed = employee.allowedCodes;
    if (!Array.isArray(allowed) || allowed.some(code => typeof code !== 'string' || !code) || new Set(allowed).size !== allowed.length) throw Error('EMPLOYEE_SITE_CONFIG_INVALID');
    let candidates = sites.filter(site => tag.siteCodes.includes(site.code) &&
      (allowed.length ? allowed.includes(site.code) : !site.company || site.company === employee.company));
    if (!candidates.length) throw Error('SITE_NOT_PERMITTED');
    // Co-located companies share one card; keep the company on the employee's
    // verified roster entry, rather than trusting a company selected in a URL.
    const sameCompany = candidates.filter(site => site.company === employee.company);
    if (sameCompany.length) candidates = sameCompany;
    if (candidates.length > 1) {
      const preferred = tag.preferredSiteByEmployee && tag.preferredSiteByEmployee[employee.employeeId];
      candidates = candidates.filter(site => site.code === preferred);
    }
    if (candidates.length !== 1) throw Error('SITE_ASSIGNMENT_REQUIRED');
    const site = candidates[0];
    return {siteCode: site.code, siteName: site.name, company: employee.company,
      source: 'NFC', distanceMeters: null, accuracyMeters: null};
  }
  return {resolve};
})();
if (typeof module !== 'undefined') module.exports = NfcSharedSites;
