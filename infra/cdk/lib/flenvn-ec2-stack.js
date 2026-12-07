"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.FlenvnEc2Stack = void 0;
const cdk = require("aws-cdk-lib");
const aws_cdk_lib_1 = require("aws-cdk-lib");
const ec2 = require("aws-cdk-lib/aws-ec2");
const iam = require("aws-cdk-lib/aws-iam");
const sqs = require("aws-cdk-lib/aws-sqs");
class FlenvnEc2Stack extends aws_cdk_lib_1.Stack {
    constructor(scope, id, props) {
        super(scope, id, props);
        const settings = this.readSettings();
        const namePrefix = `${settings.projectName}-${settings.envName}`;
        if (settings.sshCidr === '0.0.0.0/0') {
            aws_cdk_lib_1.Annotations.of(this).addWarning('SSH is open to the internet. For production, deploy with -c sshCidr=<your-ip>/32.');
        }
        if (settings.useSpot) {
            throw new Error('Spot mode is not enabled in this stack yet. Deploy On-Demand with useSpot=false, or add Launch Template Spot support first.');
        }
        const vpc = new ec2.Vpc(this, 'Vpc', {
            vpcName: `${namePrefix}-vpc`,
            maxAzs: 2,
            natGateways: 0,
            subnetConfiguration: [
                {
                    cidrMask: 24,
                    name: 'public',
                    subnetType: ec2.SubnetType.PUBLIC,
                },
            ],
        });
        const securityGroup = new ec2.SecurityGroup(this, 'InstanceSecurityGroup', {
            vpc,
            securityGroupName: `${namePrefix}-ec2-sg`,
            description: 'FLENVN EC2 security group',
            allowAllOutbound: true,
        });
        const labelingDeadLetterQueue = new sqs.Queue(this, 'VocabularyLabelingDeadLetterQueue', {
            queueName: `${namePrefix}-vocabulary-labeling-dlq`,
            retentionPeriod: cdk.Duration.days(14),
            encryption: sqs.QueueEncryption.SQS_MANAGED,
        });
        const labelingQueue = new sqs.Queue(this, 'VocabularyLabelingQueue', {
            queueName: `${namePrefix}-vocabulary-labeling`,
            visibilityTimeout: cdk.Duration.seconds(60),
            receiveMessageWaitTime: cdk.Duration.seconds(20),
            retentionPeriod: cdk.Duration.days(4),
            encryption: sqs.QueueEncryption.SQS_MANAGED,
            deadLetterQueue: {
                queue: labelingDeadLetterQueue,
                maxReceiveCount: 3,
            },
        });
        securityGroup.addIngressRule(ec2.Peer.ipv4(settings.sshCidr), ec2.Port.tcp(22), 'SSH access');
        if (settings.allowHttp) {
            securityGroup.addIngressRule(ec2.Peer.anyIpv4(), ec2.Port.tcp(80), 'HTTP access');
        }
        if (settings.allowHttps) {
            securityGroup.addIngressRule(ec2.Peer.anyIpv4(), ec2.Port.tcp(443), 'HTTPS access');
        }
        const role = new iam.Role(this, 'InstanceRole', {
            roleName: `${namePrefix}-ec2-role`,
            assumedBy: new iam.ServicePrincipal('ec2.amazonaws.com'),
            managedPolicies: [
                iam.ManagedPolicy.fromAwsManagedPolicyName('AmazonSSMManagedInstanceCore'),
            ],
        });
        const instanceProfile = new iam.CfnInstanceProfile(this, 'InstanceProfile', {
            instanceProfileName: `${namePrefix}-ec2-profile`,
            roles: [role.roleName],
        });
        labelingQueue.grantSendMessages(role);
        labelingQueue.grantConsumeMessages(role);
        // The application can remain in Singapore while Luna is invoked through
        // the verified us-east-1 Global inference profile.
        role.addToPolicy(new iam.PolicyStatement({
            actions: ['bedrock:InvokeModel'],
            resources: [
                `arn:${this.partition}:bedrock:us-east-1:${this.account}:inference-profile/global.openai.gpt-6-luna`,
                `arn:${this.partition}:bedrock:*::foundation-model/openai.gpt-6-luna`,
            ],
        }));
        const userData = ec2.UserData.forLinux();
        userData.addCommands('set -euxo pipefail', 'dnf update -y', 'dnf install -y docker git', 'systemctl enable --now docker', 'mkdir -p /opt/flenvn/postgres-data /opt/flenvn/backups', "cat >/opt/flenvn/docker-compose.yml <<'COMPOSE'", 'services:', '  postgres:', '    image: postgres:15', '    container_name: flenvn-postgres', '    restart: unless-stopped', '    environment:', '      POSTGRES_USER: flenvn_user', '      POSTGRES_PASSWORD: change-me-before-use', '      POSTGRES_DB: flenvn_db', '    ports:', '      - "127.0.0.1:5432:5432"', '    volumes:', '      - ./postgres-data:/var/lib/postgresql/data', 'COMPOSE', 'chown -R ec2-user:ec2-user /opt/flenvn');
        const machineImage = ec2.MachineImage.latestAmazonLinux2023().getImage(this);
        const instance = new ec2.CfnInstance(this, 'Instance', {
            imageId: machineImage.imageId,
            instanceType: `${settings.instanceClass}.${settings.instanceSize}`,
            iamInstanceProfile: instanceProfile.ref,
            keyName: settings.keyName,
            securityGroupIds: [securityGroup.securityGroupId],
            subnetId: vpc.selectSubnets({ subnetType: ec2.SubnetType.PUBLIC })
                .subnetIds[0],
            userData: cdk.Fn.base64(userData.render()),
            blockDeviceMappings: [
                {
                    deviceName: '/dev/xvda',
                    ebs: {
                        encrypted: true,
                        volumeSize: settings.volumeSizeGiB,
                        volumeType: ec2.EbsDeviceVolumeType.GP3,
                    },
                },
            ],
            tags: [
                {
                    key: 'Name',
                    value: `${namePrefix}-api-db`,
                },
            ],
        });
        instance.addPropertyOverride('BlockDeviceMappings.0.Ebs.DeleteOnTermination', true);
        const rootVolumePolicy = settings.useSpot
            ? 'kept when the Spot instance is interrupted or removed'
            : 'deleted when the instance is destroyed';
        aws_cdk_lib_1.Annotations.of(this).addInfo(`Root EBS volume is ${rootVolumePolicy}. Use regular pg_dump backups either way.`);
        // Keep this small map-based validation near the template edge. CfnInstance
        // accepts any valid EC2 type string, while these enum lookups catch typos.
        this.instanceClass(settings.instanceClass);
        this.instanceSize(settings.instanceSize);
        const elasticIp = new ec2.CfnEIP(this, 'ElasticIp', {
            domain: 'vpc',
            tags: [{ key: 'Name', value: `${namePrefix}-eip` }],
        });
        new ec2.CfnEIPAssociation(this, 'ElasticIpAssociation', {
            allocationId: elasticIp.attrAllocationId,
            instanceId: instance.ref,
        });
        aws_cdk_lib_1.Tags.of(this).add('Project', settings.projectName);
        aws_cdk_lib_1.Tags.of(this).add('Environment', settings.envName);
        new aws_cdk_lib_1.CfnOutput(this, 'PublicIp', {
            value: elasticIp.ref,
            description: 'Elastic public IP for the EC2 instance',
        });
        new aws_cdk_lib_1.CfnOutput(this, 'VocabularyLabelingQueueUrl', {
            value: labelingQueue.queueUrl,
            description: 'Set this value as AUTO_LABELING_QUEUE_URL',
        });
        new aws_cdk_lib_1.CfnOutput(this, 'VocabularyLabelingDeadLetterQueueUrl', {
            value: labelingDeadLetterQueue.queueUrl,
        });
        new aws_cdk_lib_1.CfnOutput(this, 'SshCommand', {
            value: settings.keyName
                ? `ssh -i <path-to-${settings.keyName}.pem> ec2-user@${elasticIp.ref}`
                : `ssh ec2-user@${elasticIp.ref}`,
            description: 'SSH command template',
        });
        new aws_cdk_lib_1.CfnOutput(this, 'PostgresNote', {
            value: 'Postgres is bound to 127.0.0.1:5432 on the EC2 instance, not exposed publicly.',
        });
    }
    readSettings() {
        return {
            projectName: this.contextString('projectName', 'flenvn'),
            envName: this.contextString('envName', 'prod'),
            instanceClass: this.contextString('instanceClass', 't2'),
            instanceSize: this.contextString('instanceSize', 'micro'),
            keyName: this.node.tryGetContext('keyName'),
            sshCidr: this.contextString('sshCidr', '0.0.0.0/0'),
            volumeSizeGiB: this.contextNumber('volumeSizeGiB', 30),
            allowHttp: this.contextBoolean('allowHttp', true),
            allowHttps: this.contextBoolean('allowHttps', true),
            useSpot: this.contextBoolean('useSpot', false),
            spotMaxPrice: this.contextString('spotMaxPrice', '0.012'),
        };
    }
    contextString(name, defaultValue) {
        const value = this.node.tryGetContext(name);
        return value === undefined ? defaultValue : String(value);
    }
    contextNumber(name, defaultValue) {
        const value = this.node.tryGetContext(name);
        if (value === undefined) {
            return defaultValue;
        }
        const parsed = Number(value);
        if (!Number.isFinite(parsed)) {
            throw new Error(`Context value "${name}" must be a number.`);
        }
        return parsed;
    }
    contextBoolean(name, defaultValue) {
        const value = this.node.tryGetContext(name);
        if (value === undefined) {
            return defaultValue;
        }
        if (typeof value === 'boolean') {
            return value;
        }
        if (value === 'true') {
            return true;
        }
        if (value === 'false') {
            return false;
        }
        throw new Error(`Context value "${name}" must be true or false.`);
    }
    instanceClass(value) {
        const normalized = value.toUpperCase().replaceAll('-', '_');
        const instanceClass = ec2.InstanceClass[normalized];
        if (!instanceClass) {
            throw new Error(`Unsupported EC2 instance class: ${value}`);
        }
        return instanceClass;
    }
    instanceSize(value) {
        const normalized = value.toUpperCase().replaceAll('-', '_');
        const instanceSize = ec2.InstanceSize[normalized];
        if (!instanceSize) {
            throw new Error(`Unsupported EC2 instance size: ${value}`);
        }
        return instanceSize;
    }
}
exports.FlenvnEc2Stack = FlenvnEc2Stack;
//# sourceMappingURL=data:application/json;base64,eyJ2ZXJzaW9uIjozLCJmaWxlIjoiZmxlbnZuLWVjMi1zdGFjay5qcyIsInNvdXJjZVJvb3QiOiIiLCJzb3VyY2VzIjpbImZsZW52bi1lYzItc3RhY2sudHMiXSwibmFtZXMiOltdLCJtYXBwaW5ncyI6Ijs7O0FBQUEsbUNBQW1DO0FBQ25DLDZDQUE4RTtBQUM5RSwyQ0FBMkM7QUFDM0MsMkNBQTJDO0FBQzNDLDJDQUEyQztBQWlCM0MsTUFBYSxjQUFlLFNBQVEsbUJBQUs7SUFDdkMsWUFBWSxLQUFnQixFQUFFLEVBQVUsRUFBRSxLQUFrQjtRQUMxRCxLQUFLLENBQUMsS0FBSyxFQUFFLEVBQUUsRUFBRSxLQUFLLENBQUMsQ0FBQztRQUV4QixNQUFNLFFBQVEsR0FBRyxJQUFJLENBQUMsWUFBWSxFQUFFLENBQUM7UUFDckMsTUFBTSxVQUFVLEdBQUcsR0FBRyxRQUFRLENBQUMsV0FBVyxJQUFJLFFBQVEsQ0FBQyxPQUFPLEVBQUUsQ0FBQztRQUVqRSxJQUFJLFFBQVEsQ0FBQyxPQUFPLEtBQUssV0FBVyxFQUFFLENBQUM7WUFDckMseUJBQVcsQ0FBQyxFQUFFLENBQUMsSUFBSSxDQUFDLENBQUMsVUFBVSxDQUM3QixtRkFBbUYsQ0FDcEYsQ0FBQztRQUNKLENBQUM7UUFFRCxJQUFJLFFBQVEsQ0FBQyxPQUFPLEVBQUUsQ0FBQztZQUNyQixNQUFNLElBQUksS0FBSyxDQUNiLDZIQUE2SCxDQUM5SCxDQUFDO1FBQ0osQ0FBQztRQUVELE1BQU0sR0FBRyxHQUFHLElBQUksR0FBRyxDQUFDLEdBQUcsQ0FBQyxJQUFJLEVBQUUsS0FBSyxFQUFFO1lBQ25DLE9BQU8sRUFBRSxHQUFHLFVBQVUsTUFBTTtZQUM1QixNQUFNLEVBQUUsQ0FBQztZQUNULFdBQVcsRUFBRSxDQUFDO1lBQ2QsbUJBQW1CLEVBQUU7Z0JBQ25CO29CQUNFLFFBQVEsRUFBRSxFQUFFO29CQUNaLElBQUksRUFBRSxRQUFRO29CQUNkLFVBQVUsRUFBRSxHQUFHLENBQUMsVUFBVSxDQUFDLE1BQU07aUJBQ2xDO2FBQ0Y7U0FDRixDQUFDLENBQUM7UUFFSCxNQUFNLGFBQWEsR0FBRyxJQUFJLEdBQUcsQ0FBQyxhQUFhLENBQUMsSUFBSSxFQUFFLHVCQUF1QixFQUFFO1lBQ3pFLEdBQUc7WUFDSCxpQkFBaUIsRUFBRSxHQUFHLFVBQVUsU0FBUztZQUN6QyxXQUFXLEVBQUUsMkJBQTJCO1lBQ3hDLGdCQUFnQixFQUFFLElBQUk7U0FDdkIsQ0FBQyxDQUFDO1FBRUgsTUFBTSx1QkFBdUIsR0FBRyxJQUFJLEdBQUcsQ0FBQyxLQUFLLENBQzNDLElBQUksRUFDSixtQ0FBbUMsRUFDbkM7WUFDRSxTQUFTLEVBQUUsR0FBRyxVQUFVLDBCQUEwQjtZQUNsRCxlQUFlLEVBQUUsR0FBRyxDQUFDLFFBQVEsQ0FBQyxJQUFJLENBQUMsRUFBRSxDQUFDO1lBQ3RDLFVBQVUsRUFBRSxHQUFHLENBQUMsZUFBZSxDQUFDLFdBQVc7U0FDNUMsQ0FDRixDQUFDO1FBRUYsTUFBTSxhQUFhLEdBQUcsSUFBSSxHQUFHLENBQUMsS0FBSyxDQUFDLElBQUksRUFBRSx5QkFBeUIsRUFBRTtZQUNuRSxTQUFTLEVBQUUsR0FBRyxVQUFVLHNCQUFzQjtZQUM5QyxpQkFBaUIsRUFBRSxHQUFHLENBQUMsUUFBUSxDQUFDLE9BQU8sQ0FBQyxFQUFFLENBQUM7WUFDM0Msc0JBQXNCLEVBQUUsR0FBRyxDQUFDLFFBQVEsQ0FBQyxPQUFPLENBQUMsRUFBRSxDQUFDO1lBQ2hELGVBQWUsRUFBRSxHQUFHLENBQUMsUUFBUSxDQUFDLElBQUksQ0FBQyxDQUFDLENBQUM7WUFDckMsVUFBVSxFQUFFLEdBQUcsQ0FBQyxlQUFlLENBQUMsV0FBVztZQUMzQyxlQUFlLEVBQUU7Z0JBQ2YsS0FBSyxFQUFFLHVCQUF1QjtnQkFDOUIsZUFBZSxFQUFFLENBQUM7YUFDbkI7U0FDRixDQUFDLENBQUM7UUFFSCxhQUFhLENBQUMsY0FBYyxDQUMxQixHQUFHLENBQUMsSUFBSSxDQUFDLElBQUksQ0FBQyxRQUFRLENBQUMsT0FBTyxDQUFDLEVBQy9CLEdBQUcsQ0FBQyxJQUFJLENBQUMsR0FBRyxDQUFDLEVBQUUsQ0FBQyxFQUNoQixZQUFZLENBQ2IsQ0FBQztRQUVGLElBQUksUUFBUSxDQUFDLFNBQVMsRUFBRSxDQUFDO1lBQ3ZCLGFBQWEsQ0FBQyxjQUFjLENBQzFCLEdBQUcsQ0FBQyxJQUFJLENBQUMsT0FBTyxFQUFFLEVBQ2xCLEdBQUcsQ0FBQyxJQUFJLENBQUMsR0FBRyxDQUFDLEVBQUUsQ0FBQyxFQUNoQixhQUFhLENBQ2QsQ0FBQztRQUNKLENBQUM7UUFFRCxJQUFJLFFBQVEsQ0FBQyxVQUFVLEVBQUUsQ0FBQztZQUN4QixhQUFhLENBQUMsY0FBYyxDQUMxQixHQUFHLENBQUMsSUFBSSxDQUFDLE9BQU8sRUFBRSxFQUNsQixHQUFHLENBQUMsSUFBSSxDQUFDLEdBQUcsQ0FBQyxHQUFHLENBQUMsRUFDakIsY0FBYyxDQUNmLENBQUM7UUFDSixDQUFDO1FBRUQsTUFBTSxJQUFJLEdBQUcsSUFBSSxHQUFHLENBQUMsSUFBSSxDQUFDLElBQUksRUFBRSxjQUFjLEVBQUU7WUFDOUMsUUFBUSxFQUFFLEdBQUcsVUFBVSxXQUFXO1lBQ2xDLFNBQVMsRUFBRSxJQUFJLEdBQUcsQ0FBQyxnQkFBZ0IsQ0FBQyxtQkFBbUIsQ0FBQztZQUN4RCxlQUFlLEVBQUU7Z0JBQ2YsR0FBRyxDQUFDLGFBQWEsQ0FBQyx3QkFBd0IsQ0FDeEMsOEJBQThCLENBQy9CO2FBQ0Y7U0FDRixDQUFDLENBQUM7UUFFSCxNQUFNLGVBQWUsR0FBRyxJQUFJLEdBQUcsQ0FBQyxrQkFBa0IsQ0FDaEQsSUFBSSxFQUNKLGlCQUFpQixFQUNqQjtZQUNFLG1CQUFtQixFQUFFLEdBQUcsVUFBVSxjQUFjO1lBQ2hELEtBQUssRUFBRSxDQUFDLElBQUksQ0FBQyxRQUFRLENBQUM7U0FDdkIsQ0FDRixDQUFDO1FBRUYsYUFBYSxDQUFDLGlCQUFpQixDQUFDLElBQUksQ0FBQyxDQUFDO1FBQ3RDLGFBQWEsQ0FBQyxvQkFBb0IsQ0FBQyxJQUFJLENBQUMsQ0FBQztRQUN6Qyx3RUFBd0U7UUFDeEUsbURBQW1EO1FBQ25ELElBQUksQ0FBQyxXQUFXLENBQ2QsSUFBSSxHQUFHLENBQUMsZUFBZSxDQUFDO1lBQ3RCLE9BQU8sRUFBRSxDQUFDLHFCQUFxQixDQUFDO1lBQ2hDLFNBQVMsRUFBRTtnQkFDVCxPQUFPLElBQUksQ0FBQyxTQUFTLHNCQUFzQixJQUFJLENBQUMsT0FBTyw2Q0FBNkM7Z0JBQ3BHLE9BQU8sSUFBSSxDQUFDLFNBQVMsZ0RBQWdEO2FBQ3RFO1NBQ0YsQ0FBQyxDQUNILENBQUM7UUFFRixNQUFNLFFBQVEsR0FBRyxHQUFHLENBQUMsUUFBUSxDQUFDLFFBQVEsRUFBRSxDQUFDO1FBQ3pDLFFBQVEsQ0FBQyxXQUFXLENBQ2xCLG9CQUFvQixFQUNwQixlQUFlLEVBQ2YsMkJBQTJCLEVBQzNCLCtCQUErQixFQUMvQix3REFBd0QsRUFDeEQsaURBQWlELEVBQ2pELFdBQVcsRUFDWCxhQUFhLEVBQ2Isd0JBQXdCLEVBQ3hCLHFDQUFxQyxFQUNyQyw2QkFBNkIsRUFDN0Isa0JBQWtCLEVBQ2xCLGtDQUFrQyxFQUNsQywrQ0FBK0MsRUFDL0MsOEJBQThCLEVBQzlCLFlBQVksRUFDWiwrQkFBK0IsRUFDL0IsY0FBYyxFQUNkLGtEQUFrRCxFQUNsRCxTQUFTLEVBQ1Qsd0NBQXdDLENBQ3pDLENBQUM7UUFFRixNQUFNLFlBQVksR0FDaEIsR0FBRyxDQUFDLFlBQVksQ0FBQyxxQkFBcUIsRUFBRSxDQUFDLFFBQVEsQ0FBQyxJQUFJLENBQUMsQ0FBQztRQUUxRCxNQUFNLFFBQVEsR0FBRyxJQUFJLEdBQUcsQ0FBQyxXQUFXLENBQUMsSUFBSSxFQUFFLFVBQVUsRUFBRTtZQUNyRCxPQUFPLEVBQUUsWUFBWSxDQUFDLE9BQU87WUFDN0IsWUFBWSxFQUFFLEdBQUcsUUFBUSxDQUFDLGFBQWEsSUFBSSxRQUFRLENBQUMsWUFBWSxFQUFFO1lBQ2xFLGtCQUFrQixFQUFFLGVBQWUsQ0FBQyxHQUFHO1lBQ3ZDLE9BQU8sRUFBRSxRQUFRLENBQUMsT0FBTztZQUN6QixnQkFBZ0IsRUFBRSxDQUFDLGFBQWEsQ0FBQyxlQUFlLENBQUM7WUFDakQsUUFBUSxFQUFFLEdBQUcsQ0FBQyxhQUFhLENBQUMsRUFBRSxVQUFVLEVBQUUsR0FBRyxDQUFDLFVBQVUsQ0FBQyxNQUFNLEVBQUUsQ0FBQztpQkFDL0QsU0FBUyxDQUFDLENBQUMsQ0FBQztZQUNmLFFBQVEsRUFBRSxHQUFHLENBQUMsRUFBRSxDQUFDLE1BQU0sQ0FBQyxRQUFRLENBQUMsTUFBTSxFQUFFLENBQUM7WUFDMUMsbUJBQW1CLEVBQUU7Z0JBQ25CO29CQUNFLFVBQVUsRUFBRSxXQUFXO29CQUN2QixHQUFHLEVBQUU7d0JBQ0gsU0FBUyxFQUFFLElBQUk7d0JBQ2YsVUFBVSxFQUFFLFFBQVEsQ0FBQyxhQUFhO3dCQUNsQyxVQUFVLEVBQUUsR0FBRyxDQUFDLG1CQUFtQixDQUFDLEdBQUc7cUJBQ3hDO2lCQUNGO2FBQ0Y7WUFDRCxJQUFJLEVBQUU7Z0JBQ0o7b0JBQ0UsR0FBRyxFQUFFLE1BQU07b0JBQ1gsS0FBSyxFQUFFLEdBQUcsVUFBVSxTQUFTO2lCQUM5QjthQUNGO1NBQ0YsQ0FBQyxDQUFDO1FBRUgsUUFBUSxDQUFDLG1CQUFtQixDQUMxQiwrQ0FBK0MsRUFDL0MsSUFBSSxDQUNMLENBQUM7UUFFRixNQUFNLGdCQUFnQixHQUFHLFFBQVEsQ0FBQyxPQUFPO1lBQ3ZDLENBQUMsQ0FBQyx1REFBdUQ7WUFDekQsQ0FBQyxDQUFDLHdDQUF3QyxDQUFDO1FBRTdDLHlCQUFXLENBQUMsRUFBRSxDQUFDLElBQUksQ0FBQyxDQUFDLE9BQU8sQ0FDMUIsc0JBQXNCLGdCQUFnQiwyQ0FBMkMsQ0FDbEYsQ0FBQztRQUVGLDJFQUEyRTtRQUMzRSwyRUFBMkU7UUFDM0UsSUFBSSxDQUFDLGFBQWEsQ0FBQyxRQUFRLENBQUMsYUFBYSxDQUFDLENBQUM7UUFDM0MsSUFBSSxDQUFDLFlBQVksQ0FBQyxRQUFRLENBQUMsWUFBWSxDQUFDLENBQUM7UUFFekMsTUFBTSxTQUFTLEdBQUcsSUFBSSxHQUFHLENBQUMsTUFBTSxDQUFDLElBQUksRUFBRSxXQUFXLEVBQUU7WUFDbEQsTUFBTSxFQUFFLEtBQUs7WUFDYixJQUFJLEVBQUUsQ0FBQyxFQUFFLEdBQUcsRUFBRSxNQUFNLEVBQUUsS0FBSyxFQUFFLEdBQUcsVUFBVSxNQUFNLEVBQUUsQ0FBQztTQUNwRCxDQUFDLENBQUM7UUFFSCxJQUFJLEdBQUcsQ0FBQyxpQkFBaUIsQ0FBQyxJQUFJLEVBQUUsc0JBQXNCLEVBQUU7WUFDdEQsWUFBWSxFQUFFLFNBQVMsQ0FBQyxnQkFBZ0I7WUFDeEMsVUFBVSxFQUFFLFFBQVEsQ0FBQyxHQUFHO1NBQ3pCLENBQUMsQ0FBQztRQUVILGtCQUFJLENBQUMsRUFBRSxDQUFDLElBQUksQ0FBQyxDQUFDLEdBQUcsQ0FBQyxTQUFTLEVBQUUsUUFBUSxDQUFDLFdBQVcsQ0FBQyxDQUFDO1FBQ25ELGtCQUFJLENBQUMsRUFBRSxDQUFDLElBQUksQ0FBQyxDQUFDLEdBQUcsQ0FBQyxhQUFhLEVBQUUsUUFBUSxDQUFDLE9BQU8sQ0FBQyxDQUFDO1FBRW5ELElBQUksdUJBQVMsQ0FBQyxJQUFJLEVBQUUsVUFBVSxFQUFFO1lBQzlCLEtBQUssRUFBRSxTQUFTLENBQUMsR0FBRztZQUNwQixXQUFXLEVBQUUsd0NBQXdDO1NBQ3RELENBQUMsQ0FBQztRQUVILElBQUksdUJBQVMsQ0FBQyxJQUFJLEVBQUUsNEJBQTRCLEVBQUU7WUFDaEQsS0FBSyxFQUFFLGFBQWEsQ0FBQyxRQUFRO1lBQzdCLFdBQVcsRUFBRSwyQ0FBMkM7U0FDekQsQ0FBQyxDQUFDO1FBRUgsSUFBSSx1QkFBUyxDQUFDLElBQUksRUFBRSxzQ0FBc0MsRUFBRTtZQUMxRCxLQUFLLEVBQUUsdUJBQXVCLENBQUMsUUFBUTtTQUN4QyxDQUFDLENBQUM7UUFFSCxJQUFJLHVCQUFTLENBQUMsSUFBSSxFQUFFLFlBQVksRUFBRTtZQUNoQyxLQUFLLEVBQUUsUUFBUSxDQUFDLE9BQU87Z0JBQ3JCLENBQUMsQ0FBQyxtQkFBbUIsUUFBUSxDQUFDLE9BQU8sa0JBQWtCLFNBQVMsQ0FBQyxHQUFHLEVBQUU7Z0JBQ3RFLENBQUMsQ0FBQyxnQkFBZ0IsU0FBUyxDQUFDLEdBQUcsRUFBRTtZQUNuQyxXQUFXLEVBQUUsc0JBQXNCO1NBQ3BDLENBQUMsQ0FBQztRQUVILElBQUksdUJBQVMsQ0FBQyxJQUFJLEVBQUUsY0FBYyxFQUFFO1lBQ2xDLEtBQUssRUFDSCxnRkFBZ0Y7U0FDbkYsQ0FBQyxDQUFDO0lBQ0wsQ0FBQztJQUVPLFlBQVk7UUFDbEIsT0FBTztZQUNMLFdBQVcsRUFBRSxJQUFJLENBQUMsYUFBYSxDQUFDLGFBQWEsRUFBRSxRQUFRLENBQUM7WUFDeEQsT0FBTyxFQUFFLElBQUksQ0FBQyxhQUFhLENBQUMsU0FBUyxFQUFFLE1BQU0sQ0FBQztZQUM5QyxhQUFhLEVBQUUsSUFBSSxDQUFDLGFBQWEsQ0FBQyxlQUFlLEVBQUUsSUFBSSxDQUFDO1lBQ3hELFlBQVksRUFBRSxJQUFJLENBQUMsYUFBYSxDQUFDLGNBQWMsRUFBRSxPQUFPLENBQUM7WUFDekQsT0FBTyxFQUFFLElBQUksQ0FBQyxJQUFJLENBQUMsYUFBYSxDQUFDLFNBQVMsQ0FBQztZQUMzQyxPQUFPLEVBQUUsSUFBSSxDQUFDLGFBQWEsQ0FBQyxTQUFTLEVBQUUsV0FBVyxDQUFDO1lBQ25ELGFBQWEsRUFBRSxJQUFJLENBQUMsYUFBYSxDQUFDLGVBQWUsRUFBRSxFQUFFLENBQUM7WUFDdEQsU0FBUyxFQUFFLElBQUksQ0FBQyxjQUFjLENBQUMsV0FBVyxFQUFFLElBQUksQ0FBQztZQUNqRCxVQUFVLEVBQUUsSUFBSSxDQUFDLGNBQWMsQ0FBQyxZQUFZLEVBQUUsSUFBSSxDQUFDO1lBQ25ELE9BQU8sRUFBRSxJQUFJLENBQUMsY0FBYyxDQUFDLFNBQVMsRUFBRSxLQUFLLENBQUM7WUFDOUMsWUFBWSxFQUFFLElBQUksQ0FBQyxhQUFhLENBQUMsY0FBYyxFQUFFLE9BQU8sQ0FBQztTQUMxRCxDQUFDO0lBQ0osQ0FBQztJQUVPLGFBQWEsQ0FBQyxJQUFZLEVBQUUsWUFBb0I7UUFDdEQsTUFBTSxLQUFLLEdBQUcsSUFBSSxDQUFDLElBQUksQ0FBQyxhQUFhLENBQUMsSUFBSSxDQUFDLENBQUM7UUFDNUMsT0FBTyxLQUFLLEtBQUssU0FBUyxDQUFDLENBQUMsQ0FBQyxZQUFZLENBQUMsQ0FBQyxDQUFDLE1BQU0sQ0FBQyxLQUFLLENBQUMsQ0FBQztJQUM1RCxDQUFDO0lBRU8sYUFBYSxDQUFDLElBQVksRUFBRSxZQUFvQjtRQUN0RCxNQUFNLEtBQUssR0FBRyxJQUFJLENBQUMsSUFBSSxDQUFDLGFBQWEsQ0FBQyxJQUFJLENBQUMsQ0FBQztRQUM1QyxJQUFJLEtBQUssS0FBSyxTQUFTLEVBQUUsQ0FBQztZQUN4QixPQUFPLFlBQVksQ0FBQztRQUN0QixDQUFDO1FBRUQsTUFBTSxNQUFNLEdBQUcsTUFBTSxDQUFDLEtBQUssQ0FBQyxDQUFDO1FBQzdCLElBQUksQ0FBQyxNQUFNLENBQUMsUUFBUSxDQUFDLE1BQU0sQ0FBQyxFQUFFLENBQUM7WUFDN0IsTUFBTSxJQUFJLEtBQUssQ0FBQyxrQkFBa0IsSUFBSSxxQkFBcUIsQ0FBQyxDQUFDO1FBQy9ELENBQUM7UUFFRCxPQUFPLE1BQU0sQ0FBQztJQUNoQixDQUFDO0lBRU8sY0FBYyxDQUFDLElBQVksRUFBRSxZQUFxQjtRQUN4RCxNQUFNLEtBQUssR0FBRyxJQUFJLENBQUMsSUFBSSxDQUFDLGFBQWEsQ0FBQyxJQUFJLENBQUMsQ0FBQztRQUM1QyxJQUFJLEtBQUssS0FBSyxTQUFTLEVBQUUsQ0FBQztZQUN4QixPQUFPLFlBQVksQ0FBQztRQUN0QixDQUFDO1FBRUQsSUFBSSxPQUFPLEtBQUssS0FBSyxTQUFTLEVBQUUsQ0FBQztZQUMvQixPQUFPLEtBQUssQ0FBQztRQUNmLENBQUM7UUFFRCxJQUFJLEtBQUssS0FBSyxNQUFNLEVBQUUsQ0FBQztZQUNyQixPQUFPLElBQUksQ0FBQztRQUNkLENBQUM7UUFFRCxJQUFJLEtBQUssS0FBSyxPQUFPLEVBQUUsQ0FBQztZQUN0QixPQUFPLEtBQUssQ0FBQztRQUNmLENBQUM7UUFFRCxNQUFNLElBQUksS0FBSyxDQUFDLGtCQUFrQixJQUFJLDBCQUEwQixDQUFDLENBQUM7SUFDcEUsQ0FBQztJQUVPLGFBQWEsQ0FBQyxLQUFhO1FBQ2pDLE1BQU0sVUFBVSxHQUFHLEtBQUssQ0FBQyxXQUFXLEVBQUUsQ0FBQyxVQUFVLENBQUMsR0FBRyxFQUFFLEdBQUcsQ0FBQyxDQUFDO1FBQzVELE1BQU0sYUFBYSxHQUNqQixHQUFHLENBQUMsYUFBYSxDQUFDLFVBQTRDLENBQUMsQ0FBQztRQUVsRSxJQUFJLENBQUMsYUFBYSxFQUFFLENBQUM7WUFDbkIsTUFBTSxJQUFJLEtBQUssQ0FBQyxtQ0FBbUMsS0FBSyxFQUFFLENBQUMsQ0FBQztRQUM5RCxDQUFDO1FBRUQsT0FBTyxhQUFhLENBQUM7SUFDdkIsQ0FBQztJQUVPLFlBQVksQ0FBQyxLQUFhO1FBQ2hDLE1BQU0sVUFBVSxHQUFHLEtBQUssQ0FBQyxXQUFXLEVBQUUsQ0FBQyxVQUFVLENBQUMsR0FBRyxFQUFFLEdBQUcsQ0FBQyxDQUFDO1FBQzVELE1BQU0sWUFBWSxHQUNoQixHQUFHLENBQUMsWUFBWSxDQUFDLFVBQTJDLENBQUMsQ0FBQztRQUVoRSxJQUFJLENBQUMsWUFBWSxFQUFFLENBQUM7WUFDbEIsTUFBTSxJQUFJLEtBQUssQ0FBQyxrQ0FBa0MsS0FBSyxFQUFFLENBQUMsQ0FBQztRQUM3RCxDQUFDO1FBRUQsT0FBTyxZQUFZLENBQUM7SUFDdEIsQ0FBQztDQUNGO0FBcFRELHdDQW9UQyIsInNvdXJjZXNDb250ZW50IjpbImltcG9ydCAqIGFzIGNkayBmcm9tICdhd3MtY2RrLWxpYic7XG5pbXBvcnQgeyBBbm5vdGF0aW9ucywgQ2ZuT3V0cHV0LCBTdGFjaywgU3RhY2tQcm9wcywgVGFncyB9IGZyb20gJ2F3cy1jZGstbGliJztcbmltcG9ydCAqIGFzIGVjMiBmcm9tICdhd3MtY2RrLWxpYi9hd3MtZWMyJztcbmltcG9ydCAqIGFzIGlhbSBmcm9tICdhd3MtY2RrLWxpYi9hd3MtaWFtJztcbmltcG9ydCAqIGFzIHNxcyBmcm9tICdhd3MtY2RrLWxpYi9hd3Mtc3FzJztcbmltcG9ydCB7IENvbnN0cnVjdCB9IGZyb20gJ2NvbnN0cnVjdHMnO1xuXG5pbnRlcmZhY2UgU3RhY2tTZXR0aW5ncyB7XG4gIHByb2plY3ROYW1lOiBzdHJpbmc7XG4gIGVudk5hbWU6IHN0cmluZztcbiAgaW5zdGFuY2VDbGFzczogc3RyaW5nO1xuICBpbnN0YW5jZVNpemU6IHN0cmluZztcbiAga2V5TmFtZT86IHN0cmluZztcbiAgc3NoQ2lkcjogc3RyaW5nO1xuICB2b2x1bWVTaXplR2lCOiBudW1iZXI7XG4gIGFsbG93SHR0cDogYm9vbGVhbjtcbiAgYWxsb3dIdHRwczogYm9vbGVhbjtcbiAgdXNlU3BvdDogYm9vbGVhbjtcbiAgc3BvdE1heFByaWNlOiBzdHJpbmc7XG59XG5cbmV4cG9ydCBjbGFzcyBGbGVudm5FYzJTdGFjayBleHRlbmRzIFN0YWNrIHtcbiAgY29uc3RydWN0b3Ioc2NvcGU6IENvbnN0cnVjdCwgaWQ6IHN0cmluZywgcHJvcHM/OiBTdGFja1Byb3BzKSB7XG4gICAgc3VwZXIoc2NvcGUsIGlkLCBwcm9wcyk7XG5cbiAgICBjb25zdCBzZXR0aW5ncyA9IHRoaXMucmVhZFNldHRpbmdzKCk7XG4gICAgY29uc3QgbmFtZVByZWZpeCA9IGAke3NldHRpbmdzLnByb2plY3ROYW1lfS0ke3NldHRpbmdzLmVudk5hbWV9YDtcblxuICAgIGlmIChzZXR0aW5ncy5zc2hDaWRyID09PSAnMC4wLjAuMC8wJykge1xuICAgICAgQW5ub3RhdGlvbnMub2YodGhpcykuYWRkV2FybmluZyhcbiAgICAgICAgJ1NTSCBpcyBvcGVuIHRvIHRoZSBpbnRlcm5ldC4gRm9yIHByb2R1Y3Rpb24sIGRlcGxveSB3aXRoIC1jIHNzaENpZHI9PHlvdXItaXA+LzMyLicsXG4gICAgICApO1xuICAgIH1cblxuICAgIGlmIChzZXR0aW5ncy51c2VTcG90KSB7XG4gICAgICB0aHJvdyBuZXcgRXJyb3IoXG4gICAgICAgICdTcG90IG1vZGUgaXMgbm90IGVuYWJsZWQgaW4gdGhpcyBzdGFjayB5ZXQuIERlcGxveSBPbi1EZW1hbmQgd2l0aCB1c2VTcG90PWZhbHNlLCBvciBhZGQgTGF1bmNoIFRlbXBsYXRlIFNwb3Qgc3VwcG9ydCBmaXJzdC4nLFxuICAgICAgKTtcbiAgICB9XG5cbiAgICBjb25zdCB2cGMgPSBuZXcgZWMyLlZwYyh0aGlzLCAnVnBjJywge1xuICAgICAgdnBjTmFtZTogYCR7bmFtZVByZWZpeH0tdnBjYCxcbiAgICAgIG1heEF6czogMixcbiAgICAgIG5hdEdhdGV3YXlzOiAwLFxuICAgICAgc3VibmV0Q29uZmlndXJhdGlvbjogW1xuICAgICAgICB7XG4gICAgICAgICAgY2lkck1hc2s6IDI0LFxuICAgICAgICAgIG5hbWU6ICdwdWJsaWMnLFxuICAgICAgICAgIHN1Ym5ldFR5cGU6IGVjMi5TdWJuZXRUeXBlLlBVQkxJQyxcbiAgICAgICAgfSxcbiAgICAgIF0sXG4gICAgfSk7XG5cbiAgICBjb25zdCBzZWN1cml0eUdyb3VwID0gbmV3IGVjMi5TZWN1cml0eUdyb3VwKHRoaXMsICdJbnN0YW5jZVNlY3VyaXR5R3JvdXAnLCB7XG4gICAgICB2cGMsXG4gICAgICBzZWN1cml0eUdyb3VwTmFtZTogYCR7bmFtZVByZWZpeH0tZWMyLXNnYCxcbiAgICAgIGRlc2NyaXB0aW9uOiAnRkxFTlZOIEVDMiBzZWN1cml0eSBncm91cCcsXG4gICAgICBhbGxvd0FsbE91dGJvdW5kOiB0cnVlLFxuICAgIH0pO1xuXG4gICAgY29uc3QgbGFiZWxpbmdEZWFkTGV0dGVyUXVldWUgPSBuZXcgc3FzLlF1ZXVlKFxuICAgICAgdGhpcyxcbiAgICAgICdWb2NhYnVsYXJ5TGFiZWxpbmdEZWFkTGV0dGVyUXVldWUnLFxuICAgICAge1xuICAgICAgICBxdWV1ZU5hbWU6IGAke25hbWVQcmVmaXh9LXZvY2FidWxhcnktbGFiZWxpbmctZGxxYCxcbiAgICAgICAgcmV0ZW50aW9uUGVyaW9kOiBjZGsuRHVyYXRpb24uZGF5cygxNCksXG4gICAgICAgIGVuY3J5cHRpb246IHNxcy5RdWV1ZUVuY3J5cHRpb24uU1FTX01BTkFHRUQsXG4gICAgICB9LFxuICAgICk7XG5cbiAgICBjb25zdCBsYWJlbGluZ1F1ZXVlID0gbmV3IHNxcy5RdWV1ZSh0aGlzLCAnVm9jYWJ1bGFyeUxhYmVsaW5nUXVldWUnLCB7XG4gICAgICBxdWV1ZU5hbWU6IGAke25hbWVQcmVmaXh9LXZvY2FidWxhcnktbGFiZWxpbmdgLFxuICAgICAgdmlzaWJpbGl0eVRpbWVvdXQ6IGNkay5EdXJhdGlvbi5zZWNvbmRzKDYwKSxcbiAgICAgIHJlY2VpdmVNZXNzYWdlV2FpdFRpbWU6IGNkay5EdXJhdGlvbi5zZWNvbmRzKDIwKSxcbiAgICAgIHJldGVudGlvblBlcmlvZDogY2RrLkR1cmF0aW9uLmRheXMoNCksXG4gICAgICBlbmNyeXB0aW9uOiBzcXMuUXVldWVFbmNyeXB0aW9uLlNRU19NQU5BR0VELFxuICAgICAgZGVhZExldHRlclF1ZXVlOiB7XG4gICAgICAgIHF1ZXVlOiBsYWJlbGluZ0RlYWRMZXR0ZXJRdWV1ZSxcbiAgICAgICAgbWF4UmVjZWl2ZUNvdW50OiAzLFxuICAgICAgfSxcbiAgICB9KTtcblxuICAgIHNlY3VyaXR5R3JvdXAuYWRkSW5ncmVzc1J1bGUoXG4gICAgICBlYzIuUGVlci5pcHY0KHNldHRpbmdzLnNzaENpZHIpLFxuICAgICAgZWMyLlBvcnQudGNwKDIyKSxcbiAgICAgICdTU0ggYWNjZXNzJyxcbiAgICApO1xuXG4gICAgaWYgKHNldHRpbmdzLmFsbG93SHR0cCkge1xuICAgICAgc2VjdXJpdHlHcm91cC5hZGRJbmdyZXNzUnVsZShcbiAgICAgICAgZWMyLlBlZXIuYW55SXB2NCgpLFxuICAgICAgICBlYzIuUG9ydC50Y3AoODApLFxuICAgICAgICAnSFRUUCBhY2Nlc3MnLFxuICAgICAgKTtcbiAgICB9XG5cbiAgICBpZiAoc2V0dGluZ3MuYWxsb3dIdHRwcykge1xuICAgICAgc2VjdXJpdHlHcm91cC5hZGRJbmdyZXNzUnVsZShcbiAgICAgICAgZWMyLlBlZXIuYW55SXB2NCgpLFxuICAgICAgICBlYzIuUG9ydC50Y3AoNDQzKSxcbiAgICAgICAgJ0hUVFBTIGFjY2VzcycsXG4gICAgICApO1xuICAgIH1cblxuICAgIGNvbnN0IHJvbGUgPSBuZXcgaWFtLlJvbGUodGhpcywgJ0luc3RhbmNlUm9sZScsIHtcbiAgICAgIHJvbGVOYW1lOiBgJHtuYW1lUHJlZml4fS1lYzItcm9sZWAsXG4gICAgICBhc3N1bWVkQnk6IG5ldyBpYW0uU2VydmljZVByaW5jaXBhbCgnZWMyLmFtYXpvbmF3cy5jb20nKSxcbiAgICAgIG1hbmFnZWRQb2xpY2llczogW1xuICAgICAgICBpYW0uTWFuYWdlZFBvbGljeS5mcm9tQXdzTWFuYWdlZFBvbGljeU5hbWUoXG4gICAgICAgICAgJ0FtYXpvblNTTU1hbmFnZWRJbnN0YW5jZUNvcmUnLFxuICAgICAgICApLFxuICAgICAgXSxcbiAgICB9KTtcblxuICAgIGNvbnN0IGluc3RhbmNlUHJvZmlsZSA9IG5ldyBpYW0uQ2ZuSW5zdGFuY2VQcm9maWxlKFxuICAgICAgdGhpcyxcbiAgICAgICdJbnN0YW5jZVByb2ZpbGUnLFxuICAgICAge1xuICAgICAgICBpbnN0YW5jZVByb2ZpbGVOYW1lOiBgJHtuYW1lUHJlZml4fS1lYzItcHJvZmlsZWAsXG4gICAgICAgIHJvbGVzOiBbcm9sZS5yb2xlTmFtZV0sXG4gICAgICB9LFxuICAgICk7XG5cbiAgICBsYWJlbGluZ1F1ZXVlLmdyYW50U2VuZE1lc3NhZ2VzKHJvbGUpO1xuICAgIGxhYmVsaW5nUXVldWUuZ3JhbnRDb25zdW1lTWVzc2FnZXMocm9sZSk7XG4gICAgLy8gVGhlIGFwcGxpY2F0aW9uIGNhbiByZW1haW4gaW4gU2luZ2Fwb3JlIHdoaWxlIEx1bmEgaXMgaW52b2tlZCB0aHJvdWdoXG4gICAgLy8gdGhlIHZlcmlmaWVkIHVzLWVhc3QtMSBHbG9iYWwgaW5mZXJlbmNlIHByb2ZpbGUuXG4gICAgcm9sZS5hZGRUb1BvbGljeShcbiAgICAgIG5ldyBpYW0uUG9saWN5U3RhdGVtZW50KHtcbiAgICAgICAgYWN0aW9uczogWydiZWRyb2NrOkludm9rZU1vZGVsJ10sXG4gICAgICAgIHJlc291cmNlczogW1xuICAgICAgICAgIGBhcm46JHt0aGlzLnBhcnRpdGlvbn06YmVkcm9jazp1cy1lYXN0LTE6JHt0aGlzLmFjY291bnR9OmluZmVyZW5jZS1wcm9maWxlL2dsb2JhbC5vcGVuYWkuZ3B0LTYtbHVuYWAsXG4gICAgICAgICAgYGFybjoke3RoaXMucGFydGl0aW9ufTpiZWRyb2NrOio6OmZvdW5kYXRpb24tbW9kZWwvb3BlbmFpLmdwdC02LWx1bmFgLFxuICAgICAgICBdLFxuICAgICAgfSksXG4gICAgKTtcblxuICAgIGNvbnN0IHVzZXJEYXRhID0gZWMyLlVzZXJEYXRhLmZvckxpbnV4KCk7XG4gICAgdXNlckRhdGEuYWRkQ29tbWFuZHMoXG4gICAgICAnc2V0IC1ldXhvIHBpcGVmYWlsJyxcbiAgICAgICdkbmYgdXBkYXRlIC15JyxcbiAgICAgICdkbmYgaW5zdGFsbCAteSBkb2NrZXIgZ2l0JyxcbiAgICAgICdzeXN0ZW1jdGwgZW5hYmxlIC0tbm93IGRvY2tlcicsXG4gICAgICAnbWtkaXIgLXAgL29wdC9mbGVudm4vcG9zdGdyZXMtZGF0YSAvb3B0L2ZsZW52bi9iYWNrdXBzJyxcbiAgICAgIFwiY2F0ID4vb3B0L2ZsZW52bi9kb2NrZXItY29tcG9zZS55bWwgPDwnQ09NUE9TRSdcIixcbiAgICAgICdzZXJ2aWNlczonLFxuICAgICAgJyAgcG9zdGdyZXM6JyxcbiAgICAgICcgICAgaW1hZ2U6IHBvc3RncmVzOjE1JyxcbiAgICAgICcgICAgY29udGFpbmVyX25hbWU6IGZsZW52bi1wb3N0Z3JlcycsXG4gICAgICAnICAgIHJlc3RhcnQ6IHVubGVzcy1zdG9wcGVkJyxcbiAgICAgICcgICAgZW52aXJvbm1lbnQ6JyxcbiAgICAgICcgICAgICBQT1NUR1JFU19VU0VSOiBmbGVudm5fdXNlcicsXG4gICAgICAnICAgICAgUE9TVEdSRVNfUEFTU1dPUkQ6IGNoYW5nZS1tZS1iZWZvcmUtdXNlJyxcbiAgICAgICcgICAgICBQT1NUR1JFU19EQjogZmxlbnZuX2RiJyxcbiAgICAgICcgICAgcG9ydHM6JyxcbiAgICAgICcgICAgICAtIFwiMTI3LjAuMC4xOjU0MzI6NTQzMlwiJyxcbiAgICAgICcgICAgdm9sdW1lczonLFxuICAgICAgJyAgICAgIC0gLi9wb3N0Z3Jlcy1kYXRhOi92YXIvbGliL3Bvc3RncmVzcWwvZGF0YScsXG4gICAgICAnQ09NUE9TRScsXG4gICAgICAnY2hvd24gLVIgZWMyLXVzZXI6ZWMyLXVzZXIgL29wdC9mbGVudm4nLFxuICAgICk7XG5cbiAgICBjb25zdCBtYWNoaW5lSW1hZ2UgPVxuICAgICAgZWMyLk1hY2hpbmVJbWFnZS5sYXRlc3RBbWF6b25MaW51eDIwMjMoKS5nZXRJbWFnZSh0aGlzKTtcblxuICAgIGNvbnN0IGluc3RhbmNlID0gbmV3IGVjMi5DZm5JbnN0YW5jZSh0aGlzLCAnSW5zdGFuY2UnLCB7XG4gICAgICBpbWFnZUlkOiBtYWNoaW5lSW1hZ2UuaW1hZ2VJZCxcbiAgICAgIGluc3RhbmNlVHlwZTogYCR7c2V0dGluZ3MuaW5zdGFuY2VDbGFzc30uJHtzZXR0aW5ncy5pbnN0YW5jZVNpemV9YCxcbiAgICAgIGlhbUluc3RhbmNlUHJvZmlsZTogaW5zdGFuY2VQcm9maWxlLnJlZixcbiAgICAgIGtleU5hbWU6IHNldHRpbmdzLmtleU5hbWUsXG4gICAgICBzZWN1cml0eUdyb3VwSWRzOiBbc2VjdXJpdHlHcm91cC5zZWN1cml0eUdyb3VwSWRdLFxuICAgICAgc3VibmV0SWQ6IHZwYy5zZWxlY3RTdWJuZXRzKHsgc3VibmV0VHlwZTogZWMyLlN1Ym5ldFR5cGUuUFVCTElDIH0pXG4gICAgICAgIC5zdWJuZXRJZHNbMF0sXG4gICAgICB1c2VyRGF0YTogY2RrLkZuLmJhc2U2NCh1c2VyRGF0YS5yZW5kZXIoKSksXG4gICAgICBibG9ja0RldmljZU1hcHBpbmdzOiBbXG4gICAgICAgIHtcbiAgICAgICAgICBkZXZpY2VOYW1lOiAnL2Rldi94dmRhJyxcbiAgICAgICAgICBlYnM6IHtcbiAgICAgICAgICAgIGVuY3J5cHRlZDogdHJ1ZSxcbiAgICAgICAgICAgIHZvbHVtZVNpemU6IHNldHRpbmdzLnZvbHVtZVNpemVHaUIsXG4gICAgICAgICAgICB2b2x1bWVUeXBlOiBlYzIuRWJzRGV2aWNlVm9sdW1lVHlwZS5HUDMsXG4gICAgICAgICAgfSxcbiAgICAgICAgfSxcbiAgICAgIF0sXG4gICAgICB0YWdzOiBbXG4gICAgICAgIHtcbiAgICAgICAgICBrZXk6ICdOYW1lJyxcbiAgICAgICAgICB2YWx1ZTogYCR7bmFtZVByZWZpeH0tYXBpLWRiYCxcbiAgICAgICAgfSxcbiAgICAgIF0sXG4gICAgfSk7XG5cbiAgICBpbnN0YW5jZS5hZGRQcm9wZXJ0eU92ZXJyaWRlKFxuICAgICAgJ0Jsb2NrRGV2aWNlTWFwcGluZ3MuMC5FYnMuRGVsZXRlT25UZXJtaW5hdGlvbicsXG4gICAgICB0cnVlLFxuICAgICk7XG5cbiAgICBjb25zdCByb290Vm9sdW1lUG9saWN5ID0gc2V0dGluZ3MudXNlU3BvdFxuICAgICAgPyAna2VwdCB3aGVuIHRoZSBTcG90IGluc3RhbmNlIGlzIGludGVycnVwdGVkIG9yIHJlbW92ZWQnXG4gICAgICA6ICdkZWxldGVkIHdoZW4gdGhlIGluc3RhbmNlIGlzIGRlc3Ryb3llZCc7XG5cbiAgICBBbm5vdGF0aW9ucy5vZih0aGlzKS5hZGRJbmZvKFxuICAgICAgYFJvb3QgRUJTIHZvbHVtZSBpcyAke3Jvb3RWb2x1bWVQb2xpY3l9LiBVc2UgcmVndWxhciBwZ19kdW1wIGJhY2t1cHMgZWl0aGVyIHdheS5gLFxuICAgICk7XG5cbiAgICAvLyBLZWVwIHRoaXMgc21hbGwgbWFwLWJhc2VkIHZhbGlkYXRpb24gbmVhciB0aGUgdGVtcGxhdGUgZWRnZS4gQ2ZuSW5zdGFuY2VcbiAgICAvLyBhY2NlcHRzIGFueSB2YWxpZCBFQzIgdHlwZSBzdHJpbmcsIHdoaWxlIHRoZXNlIGVudW0gbG9va3VwcyBjYXRjaCB0eXBvcy5cbiAgICB0aGlzLmluc3RhbmNlQ2xhc3Moc2V0dGluZ3MuaW5zdGFuY2VDbGFzcyk7XG4gICAgdGhpcy5pbnN0YW5jZVNpemUoc2V0dGluZ3MuaW5zdGFuY2VTaXplKTtcblxuICAgIGNvbnN0IGVsYXN0aWNJcCA9IG5ldyBlYzIuQ2ZuRUlQKHRoaXMsICdFbGFzdGljSXAnLCB7XG4gICAgICBkb21haW46ICd2cGMnLFxuICAgICAgdGFnczogW3sga2V5OiAnTmFtZScsIHZhbHVlOiBgJHtuYW1lUHJlZml4fS1laXBgIH1dLFxuICAgIH0pO1xuXG4gICAgbmV3IGVjMi5DZm5FSVBBc3NvY2lhdGlvbih0aGlzLCAnRWxhc3RpY0lwQXNzb2NpYXRpb24nLCB7XG4gICAgICBhbGxvY2F0aW9uSWQ6IGVsYXN0aWNJcC5hdHRyQWxsb2NhdGlvbklkLFxuICAgICAgaW5zdGFuY2VJZDogaW5zdGFuY2UucmVmLFxuICAgIH0pO1xuXG4gICAgVGFncy5vZih0aGlzKS5hZGQoJ1Byb2plY3QnLCBzZXR0aW5ncy5wcm9qZWN0TmFtZSk7XG4gICAgVGFncy5vZih0aGlzKS5hZGQoJ0Vudmlyb25tZW50Jywgc2V0dGluZ3MuZW52TmFtZSk7XG5cbiAgICBuZXcgQ2ZuT3V0cHV0KHRoaXMsICdQdWJsaWNJcCcsIHtcbiAgICAgIHZhbHVlOiBlbGFzdGljSXAucmVmLFxuICAgICAgZGVzY3JpcHRpb246ICdFbGFzdGljIHB1YmxpYyBJUCBmb3IgdGhlIEVDMiBpbnN0YW5jZScsXG4gICAgfSk7XG5cbiAgICBuZXcgQ2ZuT3V0cHV0KHRoaXMsICdWb2NhYnVsYXJ5TGFiZWxpbmdRdWV1ZVVybCcsIHtcbiAgICAgIHZhbHVlOiBsYWJlbGluZ1F1ZXVlLnF1ZXVlVXJsLFxuICAgICAgZGVzY3JpcHRpb246ICdTZXQgdGhpcyB2YWx1ZSBhcyBBVVRPX0xBQkVMSU5HX1FVRVVFX1VSTCcsXG4gICAgfSk7XG5cbiAgICBuZXcgQ2ZuT3V0cHV0KHRoaXMsICdWb2NhYnVsYXJ5TGFiZWxpbmdEZWFkTGV0dGVyUXVldWVVcmwnLCB7XG4gICAgICB2YWx1ZTogbGFiZWxpbmdEZWFkTGV0dGVyUXVldWUucXVldWVVcmwsXG4gICAgfSk7XG5cbiAgICBuZXcgQ2ZuT3V0cHV0KHRoaXMsICdTc2hDb21tYW5kJywge1xuICAgICAgdmFsdWU6IHNldHRpbmdzLmtleU5hbWVcbiAgICAgICAgPyBgc3NoIC1pIDxwYXRoLXRvLSR7c2V0dGluZ3Mua2V5TmFtZX0ucGVtPiBlYzItdXNlckAke2VsYXN0aWNJcC5yZWZ9YFxuICAgICAgICA6IGBzc2ggZWMyLXVzZXJAJHtlbGFzdGljSXAucmVmfWAsXG4gICAgICBkZXNjcmlwdGlvbjogJ1NTSCBjb21tYW5kIHRlbXBsYXRlJyxcbiAgICB9KTtcblxuICAgIG5ldyBDZm5PdXRwdXQodGhpcywgJ1Bvc3RncmVzTm90ZScsIHtcbiAgICAgIHZhbHVlOlxuICAgICAgICAnUG9zdGdyZXMgaXMgYm91bmQgdG8gMTI3LjAuMC4xOjU0MzIgb24gdGhlIEVDMiBpbnN0YW5jZSwgbm90IGV4cG9zZWQgcHVibGljbHkuJyxcbiAgICB9KTtcbiAgfVxuXG4gIHByaXZhdGUgcmVhZFNldHRpbmdzKCk6IFN0YWNrU2V0dGluZ3Mge1xuICAgIHJldHVybiB7XG4gICAgICBwcm9qZWN0TmFtZTogdGhpcy5jb250ZXh0U3RyaW5nKCdwcm9qZWN0TmFtZScsICdmbGVudm4nKSxcbiAgICAgIGVudk5hbWU6IHRoaXMuY29udGV4dFN0cmluZygnZW52TmFtZScsICdwcm9kJyksXG4gICAgICBpbnN0YW5jZUNsYXNzOiB0aGlzLmNvbnRleHRTdHJpbmcoJ2luc3RhbmNlQ2xhc3MnLCAndDInKSxcbiAgICAgIGluc3RhbmNlU2l6ZTogdGhpcy5jb250ZXh0U3RyaW5nKCdpbnN0YW5jZVNpemUnLCAnbWljcm8nKSxcbiAgICAgIGtleU5hbWU6IHRoaXMubm9kZS50cnlHZXRDb250ZXh0KCdrZXlOYW1lJyksXG4gICAgICBzc2hDaWRyOiB0aGlzLmNvbnRleHRTdHJpbmcoJ3NzaENpZHInLCAnMC4wLjAuMC8wJyksXG4gICAgICB2b2x1bWVTaXplR2lCOiB0aGlzLmNvbnRleHROdW1iZXIoJ3ZvbHVtZVNpemVHaUInLCAzMCksXG4gICAgICBhbGxvd0h0dHA6IHRoaXMuY29udGV4dEJvb2xlYW4oJ2FsbG93SHR0cCcsIHRydWUpLFxuICAgICAgYWxsb3dIdHRwczogdGhpcy5jb250ZXh0Qm9vbGVhbignYWxsb3dIdHRwcycsIHRydWUpLFxuICAgICAgdXNlU3BvdDogdGhpcy5jb250ZXh0Qm9vbGVhbigndXNlU3BvdCcsIGZhbHNlKSxcbiAgICAgIHNwb3RNYXhQcmljZTogdGhpcy5jb250ZXh0U3RyaW5nKCdzcG90TWF4UHJpY2UnLCAnMC4wMTInKSxcbiAgICB9O1xuICB9XG5cbiAgcHJpdmF0ZSBjb250ZXh0U3RyaW5nKG5hbWU6IHN0cmluZywgZGVmYXVsdFZhbHVlOiBzdHJpbmcpOiBzdHJpbmcge1xuICAgIGNvbnN0IHZhbHVlID0gdGhpcy5ub2RlLnRyeUdldENvbnRleHQobmFtZSk7XG4gICAgcmV0dXJuIHZhbHVlID09PSB1bmRlZmluZWQgPyBkZWZhdWx0VmFsdWUgOiBTdHJpbmcodmFsdWUpO1xuICB9XG5cbiAgcHJpdmF0ZSBjb250ZXh0TnVtYmVyKG5hbWU6IHN0cmluZywgZGVmYXVsdFZhbHVlOiBudW1iZXIpOiBudW1iZXIge1xuICAgIGNvbnN0IHZhbHVlID0gdGhpcy5ub2RlLnRyeUdldENvbnRleHQobmFtZSk7XG4gICAgaWYgKHZhbHVlID09PSB1bmRlZmluZWQpIHtcbiAgICAgIHJldHVybiBkZWZhdWx0VmFsdWU7XG4gICAgfVxuXG4gICAgY29uc3QgcGFyc2VkID0gTnVtYmVyKHZhbHVlKTtcbiAgICBpZiAoIU51bWJlci5pc0Zpbml0ZShwYXJzZWQpKSB7XG4gICAgICB0aHJvdyBuZXcgRXJyb3IoYENvbnRleHQgdmFsdWUgXCIke25hbWV9XCIgbXVzdCBiZSBhIG51bWJlci5gKTtcbiAgICB9XG5cbiAgICByZXR1cm4gcGFyc2VkO1xuICB9XG5cbiAgcHJpdmF0ZSBjb250ZXh0Qm9vbGVhbihuYW1lOiBzdHJpbmcsIGRlZmF1bHRWYWx1ZTogYm9vbGVhbik6IGJvb2xlYW4ge1xuICAgIGNvbnN0IHZhbHVlID0gdGhpcy5ub2RlLnRyeUdldENvbnRleHQobmFtZSk7XG4gICAgaWYgKHZhbHVlID09PSB1bmRlZmluZWQpIHtcbiAgICAgIHJldHVybiBkZWZhdWx0VmFsdWU7XG4gICAgfVxuXG4gICAgaWYgKHR5cGVvZiB2YWx1ZSA9PT0gJ2Jvb2xlYW4nKSB7XG4gICAgICByZXR1cm4gdmFsdWU7XG4gICAgfVxuXG4gICAgaWYgKHZhbHVlID09PSAndHJ1ZScpIHtcbiAgICAgIHJldHVybiB0cnVlO1xuICAgIH1cblxuICAgIGlmICh2YWx1ZSA9PT0gJ2ZhbHNlJykge1xuICAgICAgcmV0dXJuIGZhbHNlO1xuICAgIH1cblxuICAgIHRocm93IG5ldyBFcnJvcihgQ29udGV4dCB2YWx1ZSBcIiR7bmFtZX1cIiBtdXN0IGJlIHRydWUgb3IgZmFsc2UuYCk7XG4gIH1cblxuICBwcml2YXRlIGluc3RhbmNlQ2xhc3ModmFsdWU6IHN0cmluZyk6IGVjMi5JbnN0YW5jZUNsYXNzIHtcbiAgICBjb25zdCBub3JtYWxpemVkID0gdmFsdWUudG9VcHBlckNhc2UoKS5yZXBsYWNlQWxsKCctJywgJ18nKTtcbiAgICBjb25zdCBpbnN0YW5jZUNsYXNzID1cbiAgICAgIGVjMi5JbnN0YW5jZUNsYXNzW25vcm1hbGl6ZWQgYXMga2V5b2YgdHlwZW9mIGVjMi5JbnN0YW5jZUNsYXNzXTtcblxuICAgIGlmICghaW5zdGFuY2VDbGFzcykge1xuICAgICAgdGhyb3cgbmV3IEVycm9yKGBVbnN1cHBvcnRlZCBFQzIgaW5zdGFuY2UgY2xhc3M6ICR7dmFsdWV9YCk7XG4gICAgfVxuXG4gICAgcmV0dXJuIGluc3RhbmNlQ2xhc3M7XG4gIH1cblxuICBwcml2YXRlIGluc3RhbmNlU2l6ZSh2YWx1ZTogc3RyaW5nKTogZWMyLkluc3RhbmNlU2l6ZSB7XG4gICAgY29uc3Qgbm9ybWFsaXplZCA9IHZhbHVlLnRvVXBwZXJDYXNlKCkucmVwbGFjZUFsbCgnLScsICdfJyk7XG4gICAgY29uc3QgaW5zdGFuY2VTaXplID1cbiAgICAgIGVjMi5JbnN0YW5jZVNpemVbbm9ybWFsaXplZCBhcyBrZXlvZiB0eXBlb2YgZWMyLkluc3RhbmNlU2l6ZV07XG5cbiAgICBpZiAoIWluc3RhbmNlU2l6ZSkge1xuICAgICAgdGhyb3cgbmV3IEVycm9yKGBVbnN1cHBvcnRlZCBFQzIgaW5zdGFuY2Ugc2l6ZTogJHt2YWx1ZX1gKTtcbiAgICB9XG5cbiAgICByZXR1cm4gaW5zdGFuY2VTaXplO1xuICB9XG59XG4iXX0=