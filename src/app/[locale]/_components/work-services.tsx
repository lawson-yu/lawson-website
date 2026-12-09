"use client";

import Image from "next/image";
import { useEffect, useRef } from "react";
import { usePageScroll } from "@/components/public-site/desktop-smooth-scroll";
import { createShowcaseMotion, formatShowcaseNumber, revealProcess } from "./showcase-motion";
import styles from "./work-services.module.scss";

export type ProcessStage = {
  title: string;
  chartLabel: string;
  phase: string;
  description: string;
};

export type ServiceCard = {
  kind: "design" | "frontend" | "fullstack" | "agent";
  title: string;
  description: string;
  alt: string;
  indexLabel: string;
};

type WorkServicesProps = {
  processTitle: string;
  processTitleAccent: string;
  processDescription: string;
  processChartLabel: string;
  stages: ProcessStage[];
  timeline: string[];
  servicesTitle: string;
  servicesTitleAccent: string;
  servicesDescription: string;
  services: ServiceCard[];
};

export function WorkServices({
  processTitle,
  processTitleAccent,
  processDescription,
  processChartLabel,
  stages,
  timeline,
  servicesTitle,
  servicesTitleAccent,
  servicesDescription,
  services,
}: WorkServicesProps) {
  const processLines = processDescription.split("\n");
  const processSection = useRef<HTMLElement>(null);
  const servicesSection = useRef<HTMLElement>(null);
  const pageScroll = usePageScroll();

  useEffect(() => {
    const process = processSection.current;
    const service = servicesSection.current;
    const track = service?.querySelector<HTMLElement>(`.${styles["work-services__track"]}`);
    if (!process || !service || !track) return;

    const disposeProcess = revealProcess(process);
    const controller = createShowcaseMotion(
      service,
      track,
      () => {},
      (top, immediate) => pageScroll.scrollTo(top, { immediate }),
      () => pageScroll.cancel(),
    );
    return () => {
      disposeProcess();
      controller.dispose();
    };
  }, [pageScroll, services.length]);

  return (
    <>
      <section
        ref={processSection}
        data-screen="process"
        data-home-motion="process"
        className={`${styles["work-services__process"]} home-process`}
        aria-labelledby="process-title"
      >
        <div className={styles["work-services__viewport"]}>
          <div className={styles["work-services__inner"]}>
            <div className={styles["work-services__intro"]}>
              <h2 id="process-title">{processTitle}<span>{processTitleAccent}</span></h2>
              <p>
                {processLines.map((line, index) => (
                  <span key={line}>
                    {index > 0 && <br />}
                    {line}
                  </span>
                ))}
              </p>
            </div>
            <div className={styles["work-services__chart-wrap"]}>
              <div className={styles["work-services__chart"]} role="img" aria-label={processChartLabel}>
                {stages.map((stage, index) => (
                  <div className={`${styles["work-services__chart-row"]} ${styles[`work-services__chart-row--${index + 1}`]}`} key={stage.title}>
                    <span style={{ "--reveal-index": index } as React.CSSProperties}>{stage.chartLabel}</span>
                  </div>
                ))}
                <div className={styles["work-services__timeline"]} aria-hidden="true">
                  {timeline.map((label) => <span key={label}>{label}</span>)}
                </div>
              </div>
            </div>
            <div className={styles["work-services__stages"]}>
              {stages.map((stage, index) => {
                const stepNumber = formatShowcaseNumber(index);
                return (
                  <article className={styles["work-services__stage"]} key={stage.title} style={{ "--reveal-index": index } as React.CSSProperties}>
                    <span className={styles["work-services__stage-badge"]}>{stepNumber}</span>
                    <div className={styles["work-services__stage-body"]}>
                      <span className={styles["work-services__stage-number"]}>
                        <span className={styles["work-services__stage-index"]}>{stepNumber} / </span>
                        {stage.phase}
                        {timeline[index] && (
                          <span className={styles["work-services__stage-timeline"]}> · {timeline[index]}</span>
                        )}
                      </span>
                      <h3>{stage.title}</h3>
                      <p>{stage.description}</p>
                    </div>
                  </article>
                );
              })}
            </div>
          </div>
        </div>
      </section>
      <section
        ref={servicesSection}
        data-screen="services"
        data-home-motion="services"
        id="services"
        className={styles["work-services__services"]}
        style={{ "--service-height": `${services.length * 100 - 25}vh` } as React.CSSProperties}
        aria-labelledby="services-title"
      >
        <div className={styles["work-services__viewport"]}>
          <div className={styles["work-services__inner"]}>
            <div className={styles["work-services__services-intro"]}>
              <h2 id="services-title">{servicesTitle}<br /><span>{servicesTitleAccent}</span></h2>
              <p>{servicesDescription}</p>
            </div>
            <div className={styles["work-services__showcase"]}>
              <div className={styles["work-services__track"]}>
                {services.map((service) => (
                  <article className={styles["work-services__service"]} key={service.kind}>
                    <div className={styles["work-services__service-head"]}>
                      <span className={styles["work-services__service-index"]}>{service.indexLabel}</span>
                    </div>
                    <div className={styles["work-services__visual"]}>
                      <Image src={`/images/services/${service.kind}.webp`} alt={service.alt} fill sizes="(max-width: 767px) 90vw, 30vw" />
                      <span className={styles["work-services__visual-label"]} aria-hidden="true">{service.title}</span>
                    </div>
                    <div className={styles["work-services__service-copy"]}>
                      <h3>{service.title}</h3>
                      <p>{service.description}</p>
                    </div>
                  </article>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
