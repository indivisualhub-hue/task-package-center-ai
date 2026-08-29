const encode = (value) => encodeURIComponent(String(value));

const objectQuery = ({
  objectType,
  query = '',
  status = '',
  projectId,
  relationName = '',
  relationId,
  filtersJson = '',
  sort = '-updatedAt',
  page = 1,
  pageSize = 20,
}) => ({
  object_type: objectType,
  query,
  status,
  project_id: projectId,
  relation_name: relationName,
  relation_id: relationId,
  filters_json: filtersJson,
  sort,
  page,
  page_size: pageSize,
});

export class ProjectOsService {
  constructor(client) {
    this.client = client;
  }

  manifest({ objectType = '' } = {}) {
    return this.client.get('/v2/data/manifest', { object_type: objectType });
  }

  queryBusinessObjects(args) {
    return this.client.get('/v2/data/objects', objectQuery(args));
  }

  getBusinessObjectExact({ objectType, recordId }) {
    return this.client.get(`/v2/data/objects/${encode(objectType)}/${recordId}`);
  }

  getBusinessObjectPlacement({ objectType, recordId }) {
    return this.client.get(`/v2/ui/placements/${encode(objectType)}/${recordId}`);
  }

  overview({ recentLimit = 8 } = {}) {
    return this.client.get('/v2/data/cockpit-overview', { recent_limit: recentLimit });
  }

  projectDetail({ project, includeSoftwareEngineering = true }) {
    return this.client.get(`/v2/data/projects/${encode(project)}/detail`, { include_software_engineering: includeSoftwareEngineering });
  }

  listObjects(args) {
    return this.client.get('/v2/data/objects', objectQuery(args));
  }

  domainStatus({ domain, includeWorkflowHealth = true }) {
    return this.client.get(`/v2/data/domains/${encode(domain)}/workflow-status`, { include_workflow_health: includeWorkflowHealth });
  }

  centralOverview() {
    return this.client.get('/v2/data/central/overview');
  }

  centralSectionDetail({ section }) {
    return this.client.get(`/v2/data/central/sections/${encode(section)}`);
  }

  centralProjectDetail({ project }) {
    return this.client.get(`/v2/data/central/projects/${encode(project)}`);
  }

  centralWorkItemDetail({ workItem }) {
    return this.client.get(`/v2/data/central/work-items/${encode(workItem)}`);
  }

  listCentralObjects(args) {
    return this.client.get('/v2/data/objects', objectQuery(args));
  }

  centralReferenceAndRules({ section = '', reviewState = 'all' } = {}) {
    return this.client.get('/v2/data/central/reference-rules', { section, review_state: reviewState });
  }

  listFrontendPages() {
    return this.client.get('/v2/ui/pages');
  }

  getFrontendPageContract({ pageKey }) {
    return this.client.get(`/v2/ui/pages/${encode(pageKey)}`);
  }
}
