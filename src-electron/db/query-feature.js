/**
 *
 *    Copyright (c) 2021 Silicon Labs
 *
 *    Licensed under the Apache License, Version 2.0 (the "License");
 *    you may not use this file except in compliance with the License.
 *    You may obtain a copy of the License at
 *
 *        http://www.apache.org/licenses/LICENSE-2.0
 *
 *    Unless required by applicable law or agreed to in writing, software
 *    distributed under the License is distributed on an "AS IS" BASIS,
 *    WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 *    See the License for the specific language governing permissions and
 *    limitations under the License.
 */

/**
 * This module provides queries for cluster features.
 *
 * Features are a Matter concept that Zigbee does not have, so feature SQL
 * belongs here rather than in the query modules both protocols share. Matter
 * logic that is not a query belongs in sdk/matter.js.
 *
 * @module DB API: feature related queries
 */
const dbApi = require('./db-api')
const dbMapping = require('./db-mapping')
const querySessionNotification = require('./query-session-notification')
const dbEnum = require('../../src-shared/db-enum.js')

/**
 * Get all device type features associated with a list of device type refs and an endpoint.
 * Join ENDPOINT_TYPE_ATTRIBUTE and ATTRIBUTE table to get featureMap attribute associated with the feature,
 * so the frontend could get and set featureMap bit easier.
 * Only return features with cluster on the side specified in the device type.
 *
 * @export
 * @param {*} db
 * @param {*} deviceTypeRefs
 * @param {*} endpointTypeRef
 * @returns All feature information and device type conformance
 * with associated device type, cluster, and featureMap attribute details
 */
async function getFeaturesByDeviceTypeRefs(
  db,
  deviceTypeRefs,
  endpointTypeRef
) {
  let arg = []
  let deviceTypeRefsSql = deviceTypeRefs.map(() => '?').join(', ')
  arg.push(...deviceTypeRefs)
  arg.push(endpointTypeRef)
  let features = await dbApi.dbAll(
    db,
    `
    SELECT
			D.DESCRIPTION AS DEVICE_TYPE_NAME,
			DC.DEVICE_TYPE_CLUSTER_ID,
      DC.CLUSTER_REF,
			DC.CLUSTER_NAME,
			DC.INCLUDE_SERVER,
			DC.INCLUDE_CLIENT,
			DF.DEVICE_TYPE_CLUSTER_CONFORMANCE,
			F.FEATURE_ID,
			F.NAME AS FEATURE_NAME,
			F.CODE,
			F.BIT,
			F.DESCRIPTION,
			ETC.ENDPOINT_TYPE_CLUSTER_ID,
			ETA.ENDPOINT_TYPE_ATTRIBUTE_ID AS FEATURE_MAP_ATTRIBUTE_ID,
			ETA.DEFAULT_VALUE AS FEATURE_MAP_VALUE
    FROM
			DEVICE_TYPE D
    JOIN
			DEVICE_TYPE_CLUSTER DC
    ON 
			D.DEVICE_TYPE_ID = DC.DEVICE_TYPE_REF
    JOIN
			DEVICE_TYPE_FEATURE DF
    ON 
			DC.DEVICE_TYPE_CLUSTER_ID = DF.DEVICE_TYPE_CLUSTER_REF
    JOIN
			FEATURE F
    ON
			DF.FEATURE_REF = F.FEATURE_ID
    JOIN
			ENDPOINT_TYPE_CLUSTER ETC
    ON
			DC.CLUSTER_REF = ETC.CLUSTER_REF
    JOIN
			ENDPOINT_TYPE_ATTRIBUTE ETA
    ON
			ETC.ENDPOINT_TYPE_CLUSTER_ID = ETA.ENDPOINT_TYPE_CLUSTER_REF
    JOIN
			ATTRIBUTE A
    ON
			ETA.ATTRIBUTE_REF = A.ATTRIBUTE_ID
    WHERE
			D.DEVICE_TYPE_ID IN (${deviceTypeRefsSql})
    AND
			ETC.ENDPOINT_TYPE_REF = ?
    AND
      A.NAME = '${dbEnum.featureMapAttribute.name}'
    AND
      A.CODE = ${dbEnum.featureMapAttribute.code}
    AND
			(
				(DC.INCLUDE_SERVER = 1 AND ETC.SIDE = 'server')
					OR
				(DC.INCLUDE_CLIENT = 1 AND ETC.SIDE = 'client')
			)
    ORDER BY
			D.DEVICE_TYPE_ID,
			DC.CLUSTER_REF,
			F.BIT
    `,
    arg
  )
  let deviceTypeFeatures = features.map(dbMapping.map.deviceTypeFeature)

  /* For a device type feature under the same endpoint and cluster, but different device types,  
    merge their rows into one and combine their device type names into a list. */
  let result = []
  deviceTypeFeatures.forEach((row) => {
    const key = `${row.endpointTypeClusterId}-${row.featureId}`
    if (key in result) {
      let existingRow = result[key]
      if (!existingRow.deviceTypes.includes(row.deviceType)) {
        existingRow.deviceTypes.push(row.deviceType)
      }
    } else {
      result[key] = {
        ...row,
        deviceTypes: [row.deviceType]
      }
      delete result[key].deviceType
    }
  })

  return Object.values(result)
}

/**
 * Retrieves all features from given package ids.
 *
 * @param {*} db
 * @param {*} packageIds
 * @returns promise of an array of features
 */
async function selectAllFeatures(db, packageIds) {
  let rows = await dbApi.dbAll(
    db,
    `
    SELECT
      F.FEATURE_ID,
      F.NAME,
      F.CODE,
      F.BIT,
      F.DESCRIPTION,
      F.CONFORMANCE,
      F.PACKAGE_REF,
      F.CLUSTER_REF
    FROM
      FEATURE AS F
    INNER JOIN
      CLUSTER AS C
    ON
      F.CLUSTER_REF = C.CLUSTER_ID
    WHERE
      F.PACKAGE_REF in (${dbApi.toInClause(packageIds)})
    ORDER BY
      C.CODE,
      F.BIT
    `
  )
  return rows.map(dbMapping.map.clusterFeature)
}

/**
 * Retrieves features for a given cluster Id.
 *
 * @param {*} db
 * @param {*} clusterId
 * @returns promise of an array of features in the cluster
 */
async function selectFeaturesByClusterId(db, clusterId) {
  let rows = await dbApi.dbAll(
    db,
    `
    SELECT
      FEATURE_ID,
      NAME,
      CODE,
      BIT,
      DESCRIPTION,
      CONFORMANCE,
      PACKAGE_REF,
      CLUSTER_REF
    FROM
      FEATURE
    WHERE
      CLUSTER_REF = ?
    ORDER BY
      BIT
    `,
    [clusterId]
  )
  return rows.map(dbMapping.map.clusterFeature)
}

/**
 * Retrieves the device type features associated to an endpoint type id and cluster id
 * Note: Use clusterId as 'all' to get all features for an endpoint type id.
 * @param {*} db
 * @param {*} endpointTypeId
 * @param {*} clusterId
 * @returns promise with zcl device type feature information based on endpoint type id and cluster id
 */
async function selectDeviceTypeFeaturesByEndpointTypeIdAndClusterId(
  db,
  endpointTypeId,
  clusterId
) {
  let rows = await dbApi.dbAll(
    db,
    `
  SELECT
    ETD.ENDPOINT_TYPE_DEVICE_ID,
    ETD.DEVICE_TYPE_REF,
    ETD.ENDPOINT_TYPE_REF,
    ETD.DEVICE_TYPE_ORDER,
    ETD.DEVICE_IDENTIFIER,
    ETD.DEVICE_VERSION,
    FEATURE.FEATURE_ID,
    FEATURE.NAME AS FEATURE_NAME,
    FEATURE.CODE AS FEATURE_CODE,
    FEATURE.BIT AS FEATURE_BIT,
    DEVICE_TYPE_CLUSTER.CLUSTER_REF,
    DEVICE_TYPE_FEATURE.DEVICE_TYPE_CLUSTER_CONFORMANCE
  FROM
    ENDPOINT_TYPE_DEVICE AS ETD
  INNER JOIN
    DEVICE_TYPE
  ON
    ETD.DEVICE_TYPE_REF = DEVICE_TYPE.DEVICE_TYPE_ID
  INNER JOIN
    DEVICE_TYPE_CLUSTER
  ON
    DEVICE_TYPE_CLUSTER.DEVICE_TYPE_REF = DEVICE_TYPE.DEVICE_TYPE_ID
  INNER JOIN
    DEVICE_TYPE_FEATURE
  ON
    DEVICE_TYPE_FEATURE.DEVICE_TYPE_CLUSTER_REF = DEVICE_TYPE_CLUSTER.DEVICE_TYPE_CLUSTER_ID
  INNER JOIN
    FEATURE
  ON
    FEATURE.FEATURE_ID = DEVICE_TYPE_FEATURE.FEATURE_REF
  WHERE
    ETD.ENDPOINT_TYPE_REF = ${endpointTypeId}` +
      (clusterId != 'all'
        ? ` AND
        DEVICE_TYPE_CLUSTER.CLUSTER_REF = ${clusterId}`
        : ``)
  )
  return rows.map(dbMapping.map.endpointTypeDeviceExtended)
}

/**
 * Disable obsolete features that are enabled on an endpoint type by clearing
 * their FeatureMap bits, and warn about each of them.
 *
 * @param {*} db
 * @param {*} sessionId
 * @param {*} endpointTypeId
 * @returns {Promise<Array>} identities of the features that were disabled
 */
async function disableObsoleteFeatures(db, sessionId, endpointTypeId) {
  const obsolete = dbEnum.conformanceTag.obsolete
  const disabledFeatures = []
  const obsoleteFeatures = await dbApi.dbAll(
    db,
    `SELECT DISTINCT F.FEATURE_ID AS ID, F.NAME, F.CODE, C.NAME AS CLUSTER_NAME,
      EP.NAME AS ENDPOINT_TYPE_NAME,
      ETA.ENDPOINT_TYPE_ATTRIBUTE_ID AS FEATURE_MAP_ATTRIBUTE_ID, ETA.DEFAULT_VALUE AS FEATURE_MAP_VALUE, F.BIT
      FROM FEATURE F
      JOIN CLUSTER C ON C.CLUSTER_ID = F.CLUSTER_REF
      JOIN ENDPOINT_TYPE_CLUSTER ETC ON ETC.CLUSTER_REF = F.CLUSTER_REF
      JOIN ENDPOINT_TYPE EP ON EP.ENDPOINT_TYPE_ID = ETC.ENDPOINT_TYPE_REF
      JOIN ENDPOINT_TYPE_ATTRIBUTE ETA ON ETA.ENDPOINT_TYPE_CLUSTER_REF = ETC.ENDPOINT_TYPE_CLUSTER_ID
      JOIN ATTRIBUTE A ON A.ATTRIBUTE_ID = ETA.ATTRIBUTE_REF
      LEFT JOIN DEVICE_TYPE_FEATURE DTF ON DTF.FEATURE_REF = F.FEATURE_ID
      LEFT JOIN DEVICE_TYPE_CLUSTER DTC ON DTC.DEVICE_TYPE_CLUSTER_ID = DTF.DEVICE_TYPE_CLUSTER_REF
      LEFT JOIN ENDPOINT_TYPE_DEVICE ETD ON ETD.DEVICE_TYPE_REF = DTC.DEVICE_TYPE_REF
        AND ETD.ENDPOINT_TYPE_REF = ETC.ENDPOINT_TYPE_REF
      WHERE ETC.ENDPOINT_TYPE_REF = ? AND A.NAME = ? AND A.CODE = ?
        AND ETA.INCLUDED = 1
        AND (F.CONFORMANCE = ? OR
          (ETD.ENDPOINT_TYPE_REF IS NOT NULL AND DTF.DEVICE_TYPE_CLUSTER_CONFORMANCE = ?))`,
    [
      endpointTypeId,
      dbEnum.featureMapAttribute.name,
      dbEnum.featureMapAttribute.code,
      obsolete,
      obsolete
    ]
  )

  for (const feature of obsoleteFeatures) {
    const featureMapValue = Number.parseInt(feature.FEATURE_MAP_VALUE || '0')
    const bitValue = 2 ** Number(feature.BIT)
    if (Math.floor(featureMapValue / bitValue) % 2 === 0) continue

    const currentValue = await dbApi.dbGet(
      db,
      'SELECT DEFAULT_VALUE FROM ENDPOINT_TYPE_ATTRIBUTE WHERE ENDPOINT_TYPE_ATTRIBUTE_ID = ?',
      [feature.FEATURE_MAP_ATTRIBUTE_ID]
    )
    const currentFeatureMapValue = Number.parseInt(
      currentValue.DEFAULT_VALUE || '0'
    )
    const clearedValue = currentFeatureMapValue - bitValue
    await dbApi.dbUpdate(
      db,
      'UPDATE ENDPOINT_TYPE_ATTRIBUTE SET DEFAULT_VALUE = ? WHERE ENDPOINT_TYPE_ATTRIBUTE_ID = ?',
      [clearedValue, feature.FEATURE_MAP_ATTRIBUTE_ID]
    )
    disabledFeatures.push({
      id: feature.ID,
      name: feature.NAME,
      clusterName: feature.CLUSTER_NAME,
      code: feature.CODE,
      endpointTypeName: feature.ENDPOINT_TYPE_NAME,
      endpointTypeId
    })
    const message = `Obsolete feature ${feature.CLUSTER_NAME}.${feature.NAME} (${feature.CODE}) was automatically disabled in endpoint type ${feature.ENDPOINT_TYPE_NAME}.`
    await querySessionNotification.setWarningIfMessageNotExists(
      db,
      sessionId,
      message
    )
  }

  return disabledFeatures
}

/**
 * Check if any non-empty conformance data exist in ATTRIBUTE, COMMAND,
 * and DEVICE_TYPE_FEATURE table.
 *
 * @export
 * @param {*} db
 * @returns boolean value indicating if conformance data exists
 */
async function checkIfConformanceDataExist(db) {
  try {
    let deviceTypeFeatureRows = await dbApi.dbAll(
      db,
      'SELECT DEVICE_TYPE_CLUSTER_CONFORMANCE FROM DEVICE_TYPE_FEATURE'
    )
    let hasFeatureConformanceData = deviceTypeFeatureRows.some((row) => {
      return (
        row.DEVICE_TYPE_CLUSTER_CONFORMANCE &&
        row.DEVICE_TYPE_CLUSTER_CONFORMANCE.trim() != ''
      )
    })
    let attributeRows = await dbApi.dbAll(
      db,
      'SELECT CONFORMANCE FROM ATTRIBUTE'
    )
    let commandRows = await dbApi.dbAll(db, 'SELECT CONFORMANCE FROM COMMAND')
    let hasConformanceData = (rows) =>
      rows.some((row) => row.CONFORMANCE && row.CONFORMANCE.trim() != '')
    return (
      hasConformanceData(attributeRows) &&
      hasConformanceData(commandRows) &&
      hasFeatureConformanceData
    )
  } catch (err) {
    return false
  }
}

exports.getFeaturesByDeviceTypeRefs = getFeaturesByDeviceTypeRefs
exports.checkIfConformanceDataExist = checkIfConformanceDataExist
exports.selectAllFeatures = selectAllFeatures
exports.selectFeaturesByClusterId = selectFeaturesByClusterId
exports.selectDeviceTypeFeaturesByEndpointTypeIdAndClusterId =
  selectDeviceTypeFeaturesByEndpointTypeIdAndClusterId
exports.disableObsoleteFeatures = disableObsoleteFeatures
