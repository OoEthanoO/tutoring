"use client";

import { Fragment, useEffect, useState, type ReactNode } from "react";
import { useI18n } from "@/lib/i18n/I18nProvider";

/** Renders translated text with {name} placeholders replaced by elements, in the translation's word order. */
function fill(text: string, elements: Record<string, ReactNode>): ReactNode {
    return text.split(/(\{\w+\})/).map((part, index) => {
        const name = /^\{(\w+)\}$/.exec(part)?.[1];
        return <Fragment key={index}>{name && name in elements ? elements[name] : part}</Fragment>;
    });
}

export default function HelpMenu() {
    const { t, lang } = useI18n();
    const bold = (text: string) => <span className="font-semibold text-[var(--foreground)]">{text}</span>;
    const [contactEmail, setContactEmail] = useState("yanlearnorg@gmail.com");

    useEffect(() => {
        fetch("/api/settings/contact-email")
            .then((res) => res.json())
            .then((data) => {
                if (data.contact_email) setContactEmail(data.contact_email);
            })
            .catch((err) => console.error(err));
    }, []);
    return (
        <section className="space-y-6 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
            <header className="space-y-1">
                <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[var(--muted)]">
                    {t("Support")}
                </p>
                <h2 className="text-lg font-semibold text-[var(--foreground)]">
                    {t("How to enroll in a course")}
                </h2>
            </header>

            <div className="space-y-3">
                <p className="text-sm font-semibold text-[var(--foreground)]">
                    {t("Video Walkthrough")}
                </p>
                <div className="overflow-hidden rounded-xl border border-[var(--border)]">
                    <video
                        controls
                        playsInline
                        preload="metadata"
                        style={{ display: "block", width: "100%", height: "auto" }}
                    >
                        <source src="/images/help/enroll-walkthrough.mp4" type="video/mp4" />
                        <source src="/images/help/enroll-walkthrough.mov" type="video/quicktime" />
                        {t("Your browser does not support the video tag.")}
                    </video>
                </div>
            </div>

            <div className="space-y-8">
                {/* Step 1 */}
                <div className="space-y-3">
                    <p className="text-sm font-semibold text-[var(--foreground)]">
                        {t("Step 1: Create an Account")}
                    </p>
                    <p className="text-sm text-[var(--foreground)] leading-relaxed">
                        {fill(t("Click {signIn} in the upper right corner to register a new account or use an existing one."), {
                            signIn: bold(t("\"Sign in\"")),
                        })}
                        <span className="block mt-2 text-xs text-[var(--muted)] italic">
                            {t("Note: If a parent is registering for multiple children, please use separate accounts for each child. Each student must have their own account.")}
                        </span>
                    </p>
                </div>

                {/* Step 2 */}
                <div className="space-y-3">
                    <p className="text-sm font-semibold text-[var(--foreground)]">
                        {t("Step 2: Choose and Enroll")}
                    </p>
                    <p className="text-sm text-[var(--foreground)] leading-relaxed">
                        {fill(t("Open the {courses} tab. You can search, or filter by subject and by courses with spots available. Click on the course card you are interested in. This will open the course details page where you can review the tutor, schedule, and course details."), {
                            courses: bold(t("\"Courses\"")),
                        })}
                    </p>
                    <p className="text-sm text-[var(--foreground)] leading-relaxed">
                        {t("Inside the course details page, follow these steps:")}
                    </p>
                    <ul className="list-disc list-outside text-sm text-[var(--foreground)] space-y-2 pl-5">
                        <li>
                            {fill(t("If the course requires a donation, click {button} to make your course donation."), {
                                button: bold(t("\"Open Donation Link\"")),
                            })}
                        </li>
                        <li>
                            {fill(t("If it is a {paidCourse}, there is no donation. Send the course fee directly to the tutor using the payment details shown, then tick {checkbox}. The fee goes to the tutor, not to YanLearn and not to SickKids, and the tutor confirms that it arrived before your request is reviewed."), {
                                paidCourse: bold(t("paid course")),
                                checkbox: bold(t("\"I have sent the payment to the tutor\"")),
                            })}
                        </li>
                        <li>
                            {fill(t("Fill out the {form} embedded below."), {
                                form: bold(t("Student Application Form")),
                            })}
                        </li>
                        <li>
                            {fill(t("Once all steps are complete, click {button}."), {
                                button: bold(t("\"Submit Enrollment Request\"")),
                            })}
                        </li>
                    </ul>
                </div>

                {/* Step 3 */}
                <div className="space-y-3">
                    <p className="text-sm font-semibold text-[var(--foreground)]">
                        {t("Step 3: Track Status")}
                    </p>
                    <p className="text-sm text-[var(--foreground)] leading-relaxed">
                        {fill(t("After submitting, navigate to {myEnrollments}. Your registration will show as {underReview} while our founder reviews your application. You will receive an email notification upon approval or rejection."), {
                            myEnrollments: bold(t("\"My enrollments\"")),
                            underReview: <span className="font-semibold text-amber-600">{t("\"Under Review\"")}</span>,
                        })}
                    </p>
                    <p className="text-sm text-[var(--foreground)] leading-relaxed">
                        {fill(t("Once approved, {checkEmail}. You must also {connectDiscord} to participate — see the instructions below."), {
                            checkEmail: bold(t("check your email for instructions on how to attend your classes")),
                            connectDiscord: bold(t("connect to Discord")),
                        })}
                    </p>
                    <p className="text-sm text-[var(--foreground)] leading-relaxed">
                        {fill(t("When a course ends, a short, optional feedback form appears at the top of {myEnrollments} for 30 days, and we send one email about it. Every question is optional. Your tutor sees your answers without your name; YanLearn's leadership sees your name, so we can follow up if something went wrong."), {
                            myEnrollments: bold(t("\"My enrollments\"")),
                        })}
                    </p>
                </div>

                {/* Discord Section */}
                <div className="space-y-4 rounded-xl border border-[var(--border)] bg-[var(--surface-muted)] px-5 py-5">
                    <header className="space-y-1">
                        <p className="text-xs font-bold uppercase tracking-[0.2em] text-[var(--muted)]">
                            {t("Community")}
                        </p>
                        <h3 className="text-base font-semibold text-[var(--foreground)]">
                            {t("Join our Discord")}
                        </h3>
                    </header>
                    <p className="text-sm text-[var(--foreground)] leading-relaxed">
                        {t("We use Discord for essential communication between tutors and students. To join:")}
                    </p>
                    <ol className="list-decimal list-outside text-sm text-[var(--foreground)] space-y-1 pl-5">
                        <li>{fill(t("Click your {profileCard} (upper right)."), { profileCard: <span className="font-semibold">{t("Profile Card")}</span> })}</li>
                        <li>{fill(t("Select {connectDiscord}."), { connectDiscord: <span className="font-semibold">{t("Connect Discord")}</span> })}</li>
                        <li>{t("Follow the prompts to authorize and join.")}</li>
                    </ol>
                    {/* The Chinese version below is always shown; Chinese readers need only that one. */}
                    {lang !== "zh" ? (
                        <p className="text-sm text-[var(--foreground)] leading-relaxed">
                            If you opened YanLearn from inside WeChat (or another chat app), connecting does not work there. Tap <span className="font-semibold">···</span> at the top right, choose <span className="font-semibold">Open in Browser</span>, then sign in and connect in Safari or Chrome.
                        </p>
                    ) : null}
                    <p lang="zh-Hans" className="text-sm text-[var(--foreground)] leading-relaxed">
                        如果您是在微信（或其他聊天软件）里打开 YanLearn 的，在那里无法连接 Discord。请点击右上角的 ···，选择“在浏览器打开”，然后在 Safari 或 Chrome 中登录并连接。
                    </p>
                </div>

                <div className="space-y-3 pt-4 border-t border-[var(--border)]">
                    <p className="text-sm font-semibold text-[var(--foreground)]">
                        {t("Still need help?")}
                    </p>
                    <p className="text-sm text-[var(--foreground)]">
                        {fill(t("Email us at {email}"), {
                            email: (
                                <a
                                    href={`mailto:${contactEmail}`}
                                    className="font-semibold text-[var(--foreground)] underline decoration-2 decoration-[var(--border)] underline-offset-4 hover:decoration-[var(--foreground)] transition-all"
                                >
                                    {contactEmail}
                                </a>
                            ),
                        })}
                    </p>
                </div>
            </div>
        </section>
    );
}
