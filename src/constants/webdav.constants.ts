export const DAV_NAMESPACE = "DAV:";
export const OWNCLOUD_NAMESPACE = "http://owncloud.org/ns";
export const DIRECTORY_CONTENT_TYPE = "httpd/unix-directory";
export const RESOURCE_PROPERTIES_XML = `<?xml version="1.0" encoding="UTF-8"?>
<d:propfind xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns">
  <d:prop>
    <oc:fileid/><d:displayname/><d:resourcetype/><d:getcontentlength/>
    <d:getcontenttype/><d:getlastmodified/><d:getetag/><oc:permissions/><oc:size/>
  </d:prop>
</d:propfind>`;
