import type { LibreNMSData, NetBoxData } from "./model.js";

/**
 * In-memory Sunway University campus seed data used when live LibreNMS / NetBox
 * services are not configured in the environment.
 */
export function createSeedData(): { librenms: LibreNMSData; netbox: NetBoxData } {
  const locations: NetBoxData["locations"] = [
    { id: 10, name: "North Building", parent: null, site_id: 1 },
    { id: 11, name: "Level G", parent: 10, site_id: 1 },
    { id: 12, name: "Level 3", parent: 10, site_id: 1 },
    { id: 13, name: "Level 5", parent: 10, site_id: 1 },

    { id: 20, name: "South Building", parent: null, site_id: 1 },
    { id: 21, name: "Level G", parent: 20, site_id: 1 },
    { id: 22, name: "Level 2", parent: 20, site_id: 1 },

    { id: 30, name: "University Building", parent: null, site_id: 1 },
    { id: 31, name: "Level G", parent: 30, site_id: 1 },
    { id: 32, name: "Level 1", parent: 30, site_id: 1 },
    { id: 33, name: "Level 4", parent: 30, site_id: 1 },

    { id: 40, name: "East Building", parent: null, site_id: 1 },
    { id: 41, name: "Level G", parent: 40, site_id: 1 },
    { id: 42, name: "Level 3", parent: 40, site_id: 1 },

    { id: 50, name: "Graduate Center", parent: null, site_id: 1 },
    { id: 51, name: "Level 1", parent: 50, site_id: 1 },
  ];

  const netboxDevices: NetBoxData["devices"] = [
    {
      id: 101,
      name: "nb-core-01",
      serial: "HW6730A001",
      os_version: "VRP 8.210",
      role: "core",
      vendor: "Huawei",
      site: "Sunway",
      site_id: 1,
      location_id: 11,
      building: "North Building",
      floor: "Level G",
      ap_mac: "",
      uplink_switch: "",
    },
    {
      id: 102,
      name: "sb-core-02",
      serial: "HW6730A002",
      os_version: "VRP 8.210",
      role: "core",
      vendor: "Huawei",
      site: "Sunway",
      site_id: 1,
      location_id: 21,
      building: "South Building",
      floor: "Level G",
      ap_mac: "",
      uplink_switch: "",
    },
    {
      id: 103,
      name: "nb-dist-l3",
      serial: "HW5735B011",
      os_version: "VRP 8.210",
      role: "distribution",
      vendor: "Huawei",
      site: "Sunway",
      site_id: 1,
      location_id: 12,
      building: "North Building",
      floor: "Level 3",
      ap_mac: "",
      uplink_switch: "",
    },
    {
      id: 104,
      name: "nb-acc-l3-01",
      serial: "FCW2419L0AA",
      os_version: "IOS-XE 17.9.4a",
      role: "access",
      vendor: "Cisco",
      site: "Sunway",
      site_id: 1,
      location_id: 12,
      building: "North Building",
      floor: "Level 3",
      ap_mac: "",
      uplink_switch: "",
    },
    {
      id: 105,
      name: "nb-acc-l5-01",
      serial: "FCW2419L0AB",
      os_version: "IOS-XE 17.9.4a",
      role: "access",
      vendor: "Cisco",
      site: "Sunway",
      site_id: 1,
      location_id: 13,
      building: "North Building",
      floor: "Level 5",
      ap_mac: "",
      uplink_switch: "",
    },
    {
      id: 106,
      name: "sb-dist-l2",
      serial: "CN19K20044",
      os_version: "AOS-CX 10.10.1090",
      role: "distribution",
      vendor: "Aruba",
      site: "Sunway",
      site_id: 1,
      location_id: 22,
      building: "South Building",
      floor: "Level 2",
      ap_mac: "",
      uplink_switch: "",
    },
    {
      id: 107,
      name: "sb-acc-l2-01",
      serial: "CN19K20045",
      os_version: "AOS-CX 10.13.1000",
      role: "access",
      vendor: "Aruba",
      site: "Sunway",
      site_id: 1,
      location_id: 22,
      building: "South Building",
      floor: "Level 2",
      ap_mac: "",
      uplink_switch: "",
    },
    {
      id: 108,
      name: "nub-dist-l1",
      serial: "HW5735B022",
      os_version: "VRP 8.210",
      role: "distribution",
      vendor: "Huawei",
      site: "Sunway",
      site_id: 1,
      location_id: 32,
      building: "University Building",
      floor: "Level 1",
      ap_mac: "",
      uplink_switch: "",
    },
    {
      id: 109,
      name: "nub-acc-l4-01",
      serial: "FCW2420M101",
      os_version: "IOS-XE 17.9.4a",
      role: "access",
      vendor: "Cisco",
      site: "Sunway",
      site_id: 1,
      location_id: 33,
      building: "University Building",
      floor: "Level 4",
      ap_mac: "",
      uplink_switch: "",
    },
    {
      id: 110,
      name: "nub-acc-l4-02",
      serial: "FCW2420M102",
      os_version: "IOS-XE 17.9.4a",
      role: "access",
      vendor: "Cisco",
      site: "Sunway",
      site_id: 1,
      location_id: 33,
      building: "University Building",
      floor: "Level 4",
      ap_mac: "",
      uplink_switch: "",
    },
    {
      id: 111,
      name: "eb-dist-lg",
      serial: "NSR2401009",
      os_version: "SR Linux 24.3.2",
      role: "distribution",
      vendor: "Nokia",
      site: "Sunway",
      site_id: 1,
      location_id: 41,
      building: "East Building",
      floor: "Level G",
      ap_mac: "",
      uplink_switch: "",
    },
    {
      id: 112,
      name: "eb-acc-l3-01",
      serial: "CN19K20088",
      os_version: "AOS-CX 10.13.1000",
      role: "access",
      vendor: "Aruba",
      site: "Sunway",
      site_id: 1,
      location_id: 42,
      building: "East Building",
      floor: "Level 3",
      ap_mac: "",
      uplink_switch: "",
    },
    {
      id: 113,
      name: "gc-acc-l1-01",
      serial: "HW5735B039",
      os_version: "VRP 8.210",
      role: "access",
      vendor: "Huawei",
      site: "Sunway",
      site_id: 1,
      location_id: 51,
      building: "Graduate Center",
      floor: "Level 1",
      ap_mac: "",
      uplink_switch: "",
    },
    // Unassigned switch to demonstrate queue & suggestion
    {
      id: 114,
      name: "nb-level_3-sw9",
      serial: "FCW2421N009",
      os_version: "IOS-XE 17.9.4a",
      role: "access",
      vendor: "Cisco",
      site: "Sunway",
      site_id: 1,
      location_id: null,
      building: null,
      floor: null,
      ap_mac: "",
      uplink_switch: "",
    },
    // Access Points (inventory in NetBox)
    {
      id: 201,
      name: "ap-nb-l3-01",
      serial: "",
      os_version: "",
      role: "access-point",
      vendor: "Aruba",
      site: "Sunway",
      site_id: 1,
      location_id: 12,
      building: "North Building",
      floor: "Level 3",
      ap_mac: "00:1a:1e:c4:10:01",
      uplink_switch: "nb-acc-l3-01",
    },
    {
      id: 202,
      name: "ap-nb-l3-02",
      serial: "",
      os_version: "",
      role: "access-point",
      vendor: "Aruba",
      site: "Sunway",
      site_id: 1,
      location_id: 12,
      building: "North Building",
      floor: "Level 3",
      ap_mac: "00:1a:1e:c4:10:02",
      uplink_switch: "nb-acc-l3-01",
    },
    {
      id: 203,
      name: "ap-nb-l5-01",
      serial: "",
      os_version: "",
      role: "access-point",
      vendor: "Aruba",
      site: "Sunway",
      site_id: 1,
      location_id: 13,
      building: "North Building",
      floor: "Level 5",
      ap_mac: "00:1a:1e:c4:12:01",
      uplink_switch: "nb-acc-l5-01",
    },
    {
      id: 204,
      name: "ap-sb-l2-01",
      serial: "",
      os_version: "",
      role: "access-point",
      vendor: "Aruba",
      site: "Sunway",
      site_id: 1,
      location_id: 22,
      building: "South Building",
      floor: "Level 2",
      ap_mac: "00:1a:1e:c4:20:01",
      uplink_switch: "sb-acc-l2-01",
    },
    {
      id: 205,
      name: "ap-nub-l4-01",
      serial: "",
      os_version: "",
      role: "access-point",
      vendor: "Aruba",
      site: "Sunway",
      site_id: 1,
      location_id: 33,
      building: "University Building",
      floor: "Level 4",
      ap_mac: "00:1a:1e:c4:30:01",
      uplink_switch: "nub-acc-l4-01",
    },
    {
      id: 206,
      name: "ap-eb-l3-01",
      serial: "",
      os_version: "",
      role: "access-point",
      vendor: "Aruba",
      site: "Sunway",
      site_id: 1,
      location_id: 42,
      building: "East Building",
      floor: "Level 3",
      ap_mac: "00:1a:1e:c4:40:01",
      uplink_switch: "eb-acc-l3-01",
    },
    {
      id: 207,
      name: "ap-gc-l1-01",
      serial: "",
      os_version: "",
      role: "access-point",
      vendor: "Aruba",
      site: "Sunway",
      site_id: 1,
      location_id: 51,
      building: "Graduate Center",
      floor: "Level 1",
      ap_mac: "00:1a:1e:c4:50:01",
      uplink_switch: "gc-acc-l1-01",
    },
  ];

  const librenmsDevices: LibreNMSData["devices"] = [
    {
      device_id: 1,
      hostname: "172.16.10.1",
      sysName: "nb-core-01",
      ip: "172.16.10.1",
      status: 1,
      os: "vrp",
      version: "VRP 8.210",
      serial: "HW6730A001",
      hardware: "S6730-H48X6C",
      uptime: 4839200,
      last_polled: new Date(Date.now() - 42_000).toISOString(),
    },
    {
      device_id: 2,
      hostname: "172.16.10.2",
      sysName: "sb-core-02",
      ip: "172.16.10.2",
      status: 1,
      os: "vrp",
      version: "VRP 8.210",
      serial: "HW6730A002",
      hardware: "S6730-H48X6C",
      uptime: 4839100,
      last_polled: new Date(Date.now() - 38_000).toISOString(),
    },
    {
      device_id: 3,
      hostname: "172.16.11.10",
      sysName: "nb-dist-l3",
      ip: "172.16.11.10",
      status: 1,
      os: "vrp",
      version: "VRP 8.210",
      serial: "HW5735B011",
      hardware: "S5735-L24T4X",
      uptime: 2104400,
      last_polled: new Date(Date.now() - 35_000).toISOString(),
    },
    {
      device_id: 4,
      hostname: "172.16.11.11",
      sysName: "nb-acc-l3-01",
      ip: "172.16.11.11",
      status: 1,
      os: "iosxe",
      version: "IOS-XE 17.9.4a",
      serial: "FCW2419L0AA",
      hardware: "C9200L-48P-4X",
      uptime: 1842100,
      last_polled: new Date(Date.now() - 30_000).toISOString(),
    },
    {
      device_id: 5,
      hostname: "172.16.11.12",
      sysName: "nb-acc-l5-01",
      ip: "172.16.11.12",
      status: 1,
      os: "iosxe",
      version: "IOS-XE 17.9.4a",
      serial: "FCW2419L0AB",
      hardware: "C9200L-24P-4X",
      uptime: 1842000,
      last_polled: new Date(Date.now() - 31_000).toISOString(),
    },
    {
      device_id: 6,
      hostname: "172.16.12.10",
      sysName: "sb-dist-l2",
      ip: "172.16.12.10",
      status: 1,
      os: "arubaos-cx",
      // Intentional OS drift vs NetBox ("AOS-CX 10.10.1090")
      version: "AOS-CX 10.13.1000",
      serial: "CN19K20044",
      hardware: "JL661A 6300M",
      uptime: 912300,
      last_polled: new Date(Date.now() - 29_000).toISOString(),
    },
    {
      device_id: 7,
      hostname: "172.16.12.11",
      sysName: "sb-acc-l2-01",
      ip: "172.16.12.11",
      status: 1,
      os: "arubaos-cx",
      version: "AOS-CX 10.13.1000",
      serial: "CN19K20045",
      hardware: "JL728A 6200F",
      uptime: 912100,
      last_polled: new Date(Date.now() - 28_000).toISOString(),
    },
    {
      device_id: 8,
      hostname: "172.16.13.10",
      sysName: "nub-dist-l1",
      ip: "172.16.13.10",
      status: 1,
      os: "vrp",
      version: "VRP 8.210",
      serial: "HW5735B022",
      hardware: "S5735-L24T4X",
      uptime: 3012900,
      last_polled: new Date(Date.now() - 27_000).toISOString(),
    },
    {
      device_id: 9,
      hostname: "172.16.13.14",
      sysName: "nub-acc-l4-01",
      ip: "172.16.13.14",
      status: 0,
      status_reason: "icmp",
      os: "iosxe",
      version: "IOS-XE 17.9.4a",
      serial: "FCW2420M101",
      hardware: "C9200L-48P-4X",
      uptime: 0,
      last_polled: new Date(Date.now() - 940_000).toISOString(),
    },
    {
      device_id: 10,
      hostname: "172.16.13.15",
      sysName: "nub-acc-l4-02",
      ip: "172.16.13.15",
      status: 0,
      status_reason: "icmp",
      os: "iosxe",
      version: "IOS-XE 17.9.4a",
      serial: "FCW2420M102",
      hardware: "C9200L-24P-4X",
      uptime: 0,
      last_polled: new Date(Date.now() - 940_000).toISOString(),
    },
    {
      device_id: 11,
      hostname: "172.16.14.10",
      sysName: "eb-dist-lg",
      ip: "172.16.14.10",
      status: 1,
      os: "srlinux",
      version: "SR Linux 24.3.2",
      serial: "NSR2401009",
      hardware: "7220 IXR-D2L",
      uptime: 1520100,
      last_polled: new Date(Date.now() - 25_000).toISOString(),
    },
    {
      device_id: 12,
      hostname: "172.16.14.11",
      sysName: "eb-acc-l3-01",
      ip: "172.16.14.11",
      status: 1,
      os: "arubaos-cx",
      version: "AOS-CX 10.13.1000",
      serial: "CN19K20088",
      hardware: "JL728A 6200F",
      uptime: 1520000,
      last_polled: new Date(Date.now() - 24_000).toISOString(),
    },
    {
      device_id: 13,
      hostname: "172.16.15.10",
      sysName: "gc-acc-l1-01",
      ip: "172.16.15.10",
      status: 1,
      os: "vrp",
      version: "VRP 8.210",
      serial: "HW5735B039",
      hardware: "S5735-L24P4X",
      uptime: 2450100,
      last_polled: new Date(Date.now() - 23_000).toISOString(),
    },
    {
      device_id: 14,
      hostname: "172.16.11.19",
      sysName: "nb-level_3-sw9",
      ip: "172.16.11.19",
      status: 1,
      os: "iosxe",
      version: "IOS-XE 17.9.4a",
      serial: "FCW2421N009",
      hardware: "C9200L-24T-4X",
      uptime: 84200,
      last_polled: new Date(Date.now() - 20_000).toISOString(),
    },
  ];

  // Ports across devices
  const ports: LibreNMSData["ports"] = [
    // nb-core-01 (dev 1)
    { port_id: 1001, device_id: 1, ifName: "10GE1/0/1", ifAlias: "To sb-core-02", ifOperStatus: "up", ifAdminStatus: "up", ifSpeed: 10e9, ifPhysAddress: "00:e0:fc:01:01:01" },
    { port_id: 1002, device_id: 1, ifName: "10GE1/0/2", ifAlias: "To nb-dist-l3", ifOperStatus: "up", ifAdminStatus: "up", ifSpeed: 10e9, ifPhysAddress: "00:e0:fc:01:01:02" },
    { port_id: 1003, device_id: 1, ifName: "10GE1/0/3", ifAlias: "To nub-dist-l1", ifOperStatus: "up", ifAdminStatus: "up", ifSpeed: 10e9, ifPhysAddress: "00:e0:fc:01:01:03" },
    { port_id: 1004, device_id: 1, ifName: "10GE1/0/4", ifAlias: "To eb-dist-lg", ifOperStatus: "up", ifAdminStatus: "up", ifSpeed: 10e9, ifPhysAddress: "00:e0:fc:01:01:04" },
    { port_id: 1005, device_id: 1, ifName: "10GE1/0/5", ifAlias: "To sunway-fw-01 (WAN)", ifOperStatus: "up", ifAdminStatus: "up", ifSpeed: 10e9, ifPhysAddress: "00:e0:fc:01:01:05" },
    { port_id: 1006, device_id: 1, ifName: "MEth0/0/1", ifAlias: "Management", ifOperStatus: "up", ifAdminStatus: "up", ifSpeed: 1e9, ifPhysAddress: "00:e0:fc:01:00:01" },

    // sb-core-02 (dev 2)
    { port_id: 2001, device_id: 2, ifName: "10GE1/0/1", ifAlias: "To nb-core-01", ifOperStatus: "up", ifAdminStatus: "up", ifSpeed: 10e9, ifPhysAddress: "00:e0:fc:02:01:01" },
    { port_id: 2002, device_id: 2, ifName: "10GE1/0/2", ifAlias: "To sb-dist-l2", ifOperStatus: "up", ifAdminStatus: "up", ifSpeed: 10e9, ifPhysAddress: "00:e0:fc:02:01:02" },
    { port_id: 2003, device_id: 2, ifName: "10GE1/0/3", ifAlias: "To gc-acc-l1-01", ifOperStatus: "up", ifAdminStatus: "up", ifSpeed: 10e9, ifPhysAddress: "00:e0:fc:02:01:03" },
    { port_id: 2004, device_id: 2, ifName: "MEth0/0/1", ifAlias: "Management", ifOperStatus: "up", ifAdminStatus: "up", ifSpeed: 1e9, ifPhysAddress: "00:e0:fc:02:00:01" },

    // nb-dist-l3 (dev 3)
    { port_id: 3001, device_id: 3, ifName: "XGigabitEthernet0/0/1", ifAlias: "Uplink nb-core-01", ifOperStatus: "up", ifAdminStatus: "up", ifSpeed: 10e9, ifPhysAddress: "00:e0:fc:03:01:01" },
    { port_id: 3002, device_id: 3, ifName: "XGigabitEthernet0/0/2", ifAlias: "To nb-acc-l3-01", ifOperStatus: "up", ifAdminStatus: "up", ifSpeed: 10e9, ifPhysAddress: "00:e0:fc:03:01:02" },
    { port_id: 3003, device_id: 3, ifName: "XGigabitEthernet0/0/3", ifAlias: "To nb-acc-l5-01", ifOperStatus: "up", ifAdminStatus: "up", ifSpeed: 10e9, ifPhysAddress: "00:e0:fc:03:01:03" },
    { port_id: 3004, device_id: 3, ifName: "XGigabitEthernet0/0/4", ifAlias: "To nb-level_3-sw9", ifOperStatus: "up", ifAdminStatus: "up", ifSpeed: 10e9, ifPhysAddress: "00:e0:fc:03:01:04" },

    // nb-acc-l3-01 (dev 4)
    { port_id: 4001, device_id: 4, ifName: "TenGigabitEthernet1/1/1", ifAlias: "Uplink nb-dist-l3", ifOperStatus: "up", ifAdminStatus: "up", ifSpeed: 10e9, ifPhysAddress: "58:bf:ea:04:01:01" },
    { port_id: 4002, device_id: 4, ifName: "GigabitEthernet1/0/1", ifAlias: "ap-nb-l3-01", ifOperStatus: "up", ifAdminStatus: "up", ifSpeed: 1e9, ifPhysAddress: "58:bf:ea:04:00:01" },
    { port_id: 4003, device_id: 4, ifName: "GigabitEthernet1/0/2", ifAlias: "ap-nb-l3-02", ifOperStatus: "up", ifAdminStatus: "up", ifSpeed: 1e9, ifPhysAddress: "58:bf:ea:04:00:02" },
    { port_id: 4004, device_id: 4, ifName: "GigabitEthernet1/0/14", ifAlias: "Lab Workstation 14", ifOperStatus: "up", ifAdminStatus: "up", ifSpeed: 1e9, ifPhysAddress: "58:bf:ea:04:00:14" },
    { port_id: 4005, device_id: 4, ifName: "GigabitEthernet1/0/15", ifAlias: "Spare", ifOperStatus: "down", ifAdminStatus: "down", ifSpeed: 1e9, ifPhysAddress: "58:bf:ea:04:00:15" },

    // nb-acc-l5-01 (dev 5)
    { port_id: 5001, device_id: 5, ifName: "TenGigabitEthernet1/1/1", ifAlias: "Uplink nb-dist-l3", ifOperStatus: "up", ifAdminStatus: "up", ifSpeed: 10e9, ifPhysAddress: "58:bf:ea:05:01:01" },
    { port_id: 5002, device_id: 5, ifName: "GigabitEthernet1/0/1", ifAlias: "ap-nb-l5-01", ifOperStatus: "up", ifAdminStatus: "up", ifSpeed: 1e9, ifPhysAddress: "58:bf:ea:05:00:01" },

    // sb-dist-l2 (dev 6)
    { port_id: 6001, device_id: 6, ifName: "1/1/1", ifAlias: "Uplink sb-core-02", ifOperStatus: "up", ifAdminStatus: "up", ifSpeed: 10e9, ifPhysAddress: "94:f1:28:06:01:01" },
    { port_id: 6002, device_id: 6, ifName: "1/1/2", ifAlias: "To sb-acc-l2-01", ifOperStatus: "up", ifAdminStatus: "up", ifSpeed: 10e9, ifPhysAddress: "94:f1:28:06:01:02" },

    // sb-acc-l2-01 (dev 7)
    { port_id: 7001, device_id: 7, ifName: "1/1/49", ifAlias: "Uplink sb-dist-l2", ifOperStatus: "up", ifAdminStatus: "up", ifSpeed: 10e9, ifPhysAddress: "94:f1:28:07:01:01" },
    { port_id: 7002, device_id: 7, ifName: "1/1/1", ifAlias: "ap-sb-l2-01", ifOperStatus: "up", ifAdminStatus: "up", ifSpeed: 1e9, ifPhysAddress: "94:f1:28:07:00:01" },

    // nub-dist-l1 (dev 8)
    { port_id: 8001, device_id: 8, ifName: "XGigabitEthernet0/0/1", ifAlias: "Uplink nb-core-01", ifOperStatus: "up", ifAdminStatus: "up", ifSpeed: 10e9, ifPhysAddress: "00:e0:fc:08:01:01" },
    { port_id: 8002, device_id: 8, ifName: "XGigabitEthernet0/0/2", ifAlias: "To nub-acc-l4-01", ifOperStatus: "down", ifAdminStatus: "up", ifSpeed: 10e9, ifPhysAddress: "00:e0:fc:08:01:02" },

    // nub-acc-l4-01 (dev 9, down)
    { port_id: 9001, device_id: 9, ifName: "TenGigabitEthernet1/1/1", ifAlias: "Uplink nub-dist-l1", ifOperStatus: "down", ifAdminStatus: "up", ifSpeed: 10e9, ifPhysAddress: "58:bf:ea:09:01:01" },
    { port_id: 9002, device_id: 9, ifName: "TenGigabitEthernet1/1/2", ifAlias: "Downlink nub-acc-l4-02", ifOperStatus: "down", ifAdminStatus: "up", ifSpeed: 10e9, ifPhysAddress: "58:bf:ea:09:01:02" },

    // nub-acc-l4-02 (dev 10, down behind nub-acc-l4-01)
    { port_id: 10001, device_id: 10, ifName: "TenGigabitEthernet1/1/1", ifAlias: "Uplink nub-acc-l4-01", ifOperStatus: "down", ifAdminStatus: "up", ifSpeed: 10e9, ifPhysAddress: "58:bf:ea:10:01:01" },

    // eb-dist-lg (dev 11, Nokia SR Linux)
    { port_id: 11001, device_id: 11, ifName: "ethernet-1/1", ifAlias: "Uplink nb-core-01", ifOperStatus: "up", ifAdminStatus: "up", ifSpeed: 10e9, ifPhysAddress: "1a:02:00:11:01:01" },
    { port_id: 11002, device_id: 11, ifName: "ethernet-1/2", ifAlias: "To eb-acc-l3-01", ifOperStatus: "up", ifAdminStatus: "up", ifSpeed: 10e9, ifPhysAddress: "1a:02:00:11:01:02" },

    // eb-acc-l3-01 (dev 12)
    { port_id: 12001, device_id: 12, ifName: "1/1/49", ifAlias: "Uplink eb-dist-lg", ifOperStatus: "up", ifAdminStatus: "up", ifSpeed: 10e9, ifPhysAddress: "94:f1:28:12:01:01" },
    { port_id: 12002, device_id: 12, ifName: "1/1/1", ifAlias: "ap-eb-l3-01", ifOperStatus: "up", ifAdminStatus: "up", ifSpeed: 1e9, ifPhysAddress: "94:f1:28:12:00:01" },

    // gc-acc-l1-01 (dev 13)
    { port_id: 13001, device_id: 13, ifName: "XGigabitEthernet0/0/1", ifAlias: "Uplink sb-core-02", ifOperStatus: "up", ifAdminStatus: "up", ifSpeed: 10e9, ifPhysAddress: "00:e0:fc:13:01:01" },
    { port_id: 13002, device_id: 13, ifName: "GigabitEthernet0/0/1", ifAlias: "ap-gc-l1-01", ifOperStatus: "up", ifAdminStatus: "up", ifSpeed: 1e9, ifPhysAddress: "00:e0:fc:13:00:01" },

    // nb-level_3-sw9 (dev 14, unassigned)
    { port_id: 14001, device_id: 14, ifName: "TenGigabitEthernet1/1/1", ifAlias: "Uplink nb-dist-l3", ifOperStatus: "up", ifAdminStatus: "up", ifSpeed: 10e9, ifPhysAddress: "58:bf:ea:14:01:01" },
  ];

  const links: LibreNMSData["links"] = [
    { local_device_id: 1, local_port_id: 1001, remote_device_id: 2, remote_port_id: 2001, remote_hostname: "sb-core-02", remote_port: "10GE1/0/1", active: 1 },
    { local_device_id: 2, local_port_id: 2001, remote_device_id: 1, remote_port_id: 1001, remote_hostname: "nb-core-01", remote_port: "10GE1/0/1", active: 1 },

    { local_device_id: 1, local_port_id: 1002, remote_device_id: 3, remote_port_id: 3001, remote_hostname: "nb-dist-l3", remote_port: "XGigabitEthernet0/0/1", active: 1 },
    { local_device_id: 3, local_port_id: 3001, remote_device_id: 1, remote_port_id: 1002, remote_hostname: "nb-core-01", remote_port: "10GE1/0/2", active: 1 },

    { local_device_id: 1, local_port_id: 1003, remote_device_id: 8, remote_port_id: 8001, remote_hostname: "nub-dist-l1", remote_port: "XGigabitEthernet0/0/1", active: 1 },
    { local_device_id: 8, local_port_id: 8001, remote_device_id: 1, remote_port_id: 1003, remote_hostname: "nb-core-01", remote_port: "10GE1/0/3", active: 1 },

    { local_device_id: 1, local_port_id: 1004, remote_device_id: 11, remote_port_id: 11001, remote_hostname: "eb-dist-lg", remote_port: "ethernet-1/1", active: 1 },
    { local_device_id: 11, local_port_id: 11001, remote_device_id: 1, remote_port_id: 1004, remote_hostname: "nb-core-01", remote_port: "10GE1/0/4", active: 1 },

    // Unmonitored perimeter firewall seen via LLDP
    { local_device_id: 1, local_port_id: 1005, remote_device_id: 999, remote_port_id: 99901, remote_hostname: "sunway-fw-01", remote_port: "eth1/1", active: 1 },

    { local_device_id: 2, local_port_id: 2002, remote_device_id: 6, remote_port_id: 6001, remote_hostname: "sb-dist-l2", remote_port: "1/1/1", active: 1 },
    { local_device_id: 6, local_port_id: 6001, remote_device_id: 2, remote_port_id: 2002, remote_hostname: "sb-core-02", remote_port: "10GE1/0/2", active: 1 },

    { local_device_id: 2, local_port_id: 2003, remote_device_id: 13, remote_port_id: 13001, remote_hostname: "gc-acc-l1-01", remote_port: "XGigabitEthernet0/0/1", active: 1 },
    { local_device_id: 13, local_port_id: 13001, remote_device_id: 2, remote_port_id: 2003, remote_hostname: "sb-core-02", remote_port: "10GE1/0/3", active: 1 },

    { local_device_id: 3, local_port_id: 3002, remote_device_id: 4, remote_port_id: 4001, remote_hostname: "nb-acc-l3-01", remote_port: "TenGigabitEthernet1/1/1", active: 1 },
    { local_device_id: 4, local_port_id: 4001, remote_device_id: 3, remote_port_id: 3002, remote_hostname: "nb-dist-l3", remote_port: "XGigabitEthernet0/0/2", active: 1 },

    { local_device_id: 3, local_port_id: 3003, remote_device_id: 5, remote_port_id: 5001, remote_hostname: "nb-acc-l5-01", remote_port: "TenGigabitEthernet1/1/1", active: 1 },
    { local_device_id: 5, local_port_id: 5001, remote_device_id: 3, remote_port_id: 3003, remote_hostname: "nb-dist-l3", remote_port: "XGigabitEthernet0/0/3", active: 1 },

    { local_device_id: 3, local_port_id: 3004, remote_device_id: 14, remote_port_id: 14001, remote_hostname: "nb-level_3-sw9", remote_port: "TenGigabitEthernet1/1/1", active: 1 },
    { local_device_id: 14, local_port_id: 14001, remote_device_id: 3, remote_port_id: 3004, remote_hostname: "nb-dist-l3", remote_port: "XGigabitEthernet0/0/4", active: 1 },

    { local_device_id: 6, local_port_id: 6002, remote_device_id: 7, remote_port_id: 7001, remote_hostname: "sb-acc-l2-01", remote_port: "1/1/49", active: 1 },
    { local_device_id: 7, local_port_id: 7001, remote_device_id: 6, remote_port_id: 6002, remote_hostname: "sb-dist-l2", remote_port: "1/1/2", active: 1 },

    { local_device_id: 8, local_port_id: 8002, remote_device_id: 9, remote_port_id: 9001, remote_hostname: "nub-acc-l4-01", remote_port: "TenGigabitEthernet1/1/1", active: 1 },
    { local_device_id: 9, local_port_id: 9001, remote_device_id: 8, remote_port_id: 8002, remote_hostname: "nub-dist-l1", remote_port: "XGigabitEthernet0/0/2", active: 1 },

    { local_device_id: 9, local_port_id: 9002, remote_device_id: 10, remote_port_id: 10001, remote_hostname: "nub-acc-l4-02", remote_port: "TenGigabitEthernet1/1/1", active: 1 },
    { local_device_id: 10, local_port_id: 10001, remote_device_id: 9, remote_port_id: 9002, remote_hostname: "nub-acc-l4-01", remote_port: "TenGigabitEthernet1/1/2", active: 1 },

    { local_device_id: 11, local_port_id: 11002, remote_device_id: 12, remote_port_id: 12001, remote_hostname: "eb-acc-l3-01", remote_port: "1/1/49", active: 1 },
    { local_device_id: 12, local_port_id: 12001, remote_device_id: 11, remote_port_id: 11002, remote_hostname: "eb-dist-lg", remote_port: "ethernet-1/2", active: 1 },
  ];

  const ips: LibreNMSData["ips"] = [
    { port_id: 1006, ipv4_address: "172.16.10.1", ipv4_prefixlen: 24 },
    { port_id: 2004, ipv4_address: "172.16.10.2", ipv4_prefixlen: 24 },
    { port_id: 3001, ipv4_address: "172.16.11.10", ipv4_prefixlen: 24 },
    { port_id: 4001, ipv4_address: "172.16.11.11", ipv4_prefixlen: 24 },
    { port_id: 5001, ipv4_address: "172.16.11.12", ipv4_prefixlen: 24 },
    { port_id: 6001, ipv4_address: "172.16.12.10", ipv4_prefixlen: 24 },
    { port_id: 7001, ipv4_address: "172.16.12.11", ipv4_prefixlen: 24 },
    { port_id: 8001, ipv4_address: "172.16.13.10", ipv4_prefixlen: 24 },
    { port_id: 9001, ipv4_address: "172.16.13.14", ipv4_prefixlen: 24 },
    { port_id: 10001, ipv4_address: "172.16.13.15", ipv4_prefixlen: 24 },
    { port_id: 11001, ipv4_address: "172.16.14.10", ipv4_prefixlen: 24 },
    { port_id: 12001, ipv4_address: "172.16.14.11", ipv4_prefixlen: 24 },
    { port_id: 13001, ipv4_address: "172.16.15.10", ipv4_prefixlen: 24 },
    { port_id: 14001, ipv4_address: "172.16.11.19", ipv4_prefixlen: 24 },
  ];

  // NetBox interfaces & cables matching most of the live network, with realistic drift items
  const nbByDevName = new Map(netboxDevices.map((d) => [d.name, d.id]));
  const lnDevName = new Map(librenmsDevices.map((d) => [d.device_id, d.sysName || d.hostname]));
  const netboxInterfaces: NetBoxData["interfaces"] = [];
  const portToNbIf = new Map<number, number>();
  let nextIfId = 5000;
  for (const p of ports) {
    const devName = lnDevName.get(p.device_id);
    const nbDevId = devName ? nbByDevName.get(devName) : undefined;
    if (!nbDevId || !p.ifName) continue;
    // Leave port 4005 (Spare) unrecorded in NetBox to surface "interface not in NetBox" drift
    if (p.port_id === 4005) continue;
    const id = nextIfId++;
    // Intentional description drift on nb-core-01 10GE1/0/5
    const description = p.port_id === 1005 ? "Firewall uplink (old)" : p.ifAlias || "";
    netboxInterfaces.push({ id, device_id: nbDevId, name: p.ifName, description });
    portToNbIf.set(p.port_id, id);
  }

  const netboxCables: NetBoxData["cables"] = [];
  const seenCables = new Set<string>();
  let nextCableId = 1;
  for (const l of links) {
    const a = portToNbIf.get(l.local_port_id);
    const b = portToNbIf.get(l.remote_port_id);
    if (!a || !b) continue;
    // Leave link between nb-dist-l3 (3004) and nb-level_3-sw9 (14001) uncabled in NetBox to surface cable drift
    if (l.local_port_id === 3004 || l.remote_port_id === 3004) continue;
    const key = a < b ? `${a}|${b}` : `${b}|${a}`;
    if (seenCables.has(key)) continue;
    seenCables.add(key);
    netboxCables.push({ id: nextCableId++, ends: [a, b] });
  }

  const events: LibreNMSData["events"] = [
    {
      event_id: 901,
      datetime: "2026-12-18 08:12:00",
      device_id: 9,
      type: "state",
      severity: 5,
      message: "Device status changed to Down (ICMP unreachable)",
    },
    {
      event_id: 902,
      datetime: "2026-12-18 08:12:04",
      device_id: 10,
      type: "state",
      severity: 5,
      message: "Device status changed to Down (unreachable behind nub-acc-l4-01)",
    },
    {
      event_id: 903,
      datetime: "2026-12-18 08:11:58",
      device_id: 8,
      type: "interface",
      severity: 4,
      message: "XGigabitEthernet0/0/2 linkDown (To nub-acc-l4-01)",
    },
    {
      event_id: 904,
      datetime: "2026-12-18 07:45:10",
      device_id: 6,
      type: "system",
      severity: 4,
      message: "OS version updated: AOS-CX 10.10.1090 -> AOS-CX 10.13.1000",
    },
    {
      event_id: 905,
      datetime: "2026-12-18 06:30:00",
      device_id: 14,
      type: "discovery",
      severity: 1,
      message: "LLDP neighbour discovered on TenGigabitEthernet1/1/1 -> nb-dist-l3",
    },
    {
      event_id: 906,
      datetime: "2026-12-18 05:18:22",
      device_id: 1,
      type: "lldp",
      severity: 1,
      message: "LLDP neighbour sunway-fw-01 eth1/1 active on 10GE1/0/5",
    },
    {
      event_id: 907,
      datetime: "2026-12-18 04:00:00",
      device_id: 11,
      type: "discovery",
      severity: 1,
      message: "SNMP polled SR Linux 24.3.2 (BRIDGE-MIB not exposed)",
    },
  ];

  const alerts: LibreNMSData["alerts"] = [
    {
      id: 41,
      device_id: 9,
      hostname: "nub-acc-l4-01",
      timestamp: "2026-12-18 08:12:00",
      severity: "critical",
      name: "Device Down!",
      state: 1,
    },
  ];

  const fdb: LibreNMSData["fdb"] = [
    { port_id: 4004, device_id: 4, mac_address: "b42e991a44c2", vlan: 10 },
    { port_id: 3002, device_id: 3, mac_address: "b42e991a44c2", vlan: 10 },
    { port_id: 1002, device_id: 1, mac_address: "b42e991a44c2", vlan: 10 },
    { port_id: 7002, device_id: 7, mac_address: "001a1ec42001", vlan: 20 },
    { port_id: 6002, device_id: 6, mac_address: "001a1ec42001", vlan: 20 },
    { port_id: 13002, device_id: 13, mac_address: "001a1ec45001", vlan: 30 },
  ];

  const arp: LibreNMSData["arp"] = [
    { device_id: 1, mac_address: "b42e991a44c2", ipv4_address: "10.10.10.42" },
    { device_id: 2, mac_address: "001a1ec42001", ipv4_address: "10.20.20.15" },
    { device_id: 2, mac_address: "001a1ec45001", ipv4_address: "10.30.30.18" },
  ];

  return {
    librenms: {
      devices: librenmsDevices,
      ports,
      links,
      ips,
      events,
      alerts,
      rules: 3,
      fdb,
      arp,
    },
    netbox: {
      devices: netboxDevices,
      interfaces: netboxInterfaces,
      cables: netboxCables,
      locations,
    },
  };
}
